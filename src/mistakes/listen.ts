import { drumParts } from '../sounds/catalog.ts';
import { noteNameToMidi } from '../pianoroll/pitch.ts';
import { closest, isNoteName, isNumber, likeSounds, orList, PART_TITLES, SOLFEGE } from './names.ts';
import { nameOf, patternText, visit, type Node } from './scan.ts';
import type { Fix, Known, Mistake, Spot } from './types.ts';

/*
 * Code that runs but makes events nobody can hear. The song's own events are
 * the evidence, so this finds a wrong name wherever it was written, and
 * doesn't complain about code that never plays.
 */

interface Hap {
  value: any;
  hasOnset(): boolean;
  context?: { locations?: { start: number; end: number }[] };
}
interface Queryable {
  queryArc(from: number, to: number): Hap[];
}

const LOOPS = 32;
/** Listening ahead happens on the page's one thread, so a heavy song gets fewer loops. */
const BUDGET_MS = 60;

interface Group {
  kind: string;
  /** The word that is wrong. */
  text: string;
  value: any;
  spots: Map<string, Spot>;
}

export interface Heard {
  mistakes: Mistake[];
  /** Whether anything at all happens in the loops that were looked at. */
  events: number;
  loops: number;
}

export function checkEvents(code: string, ast: Node, pattern: Queryable, known: Known, now: () => number = () => performance.now()): Heard {
  const groups = new Map<string, Group>();
  const steps = new Map<string, { values: Set<unknown>; group: Group }>();
  const until = now() + BUDGET_MS;
  let events = 0;
  let loops = 0;

  const kits = new Map<string, boolean>();
  const hasKit = (kit: string) => {
    if (!kits.has(kit)) kits.set(kit, known.sounds().some((s) => s.startsWith(kit)));
    return kits.get(kit)!;
  };

  const add = (kind: string, text: string, hap: Hap): Group => {
    const key = `${kind} ${text}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { kind, text, value: hap.value, spots: new Map() }));
    const spot = spotOf(hap, text, code);
    if (spot) group.spots.set(`${spot.from}`, spot);
    return group;
  };

  for (; loops < LOOPS && (loops < 1 || now() < until); loops++) {
    for (const hap of pattern.queryArc(loops, loops + 1)) {
      if (!hap.hasOnset()) continue;
      events++;
      const v = hap.value;
      if (v === null || typeof v !== 'object') {
        if (!['~', '-', '_', ''].includes(String(v))) add('bare', String(v), hap);
        continue;
      }
      const kit = v.bank === undefined ? '' : `${v.bank}_`.toLowerCase();
      if (kit && known.soundsLoaded && !hasKit(kit)) add('bank', String(v.bank), hap);
      else if (v.s !== undefined && !['-', '~', '_'].includes(v.s) && !known.hasSound(v.bank ? `${v.bank}_${v.s}` : String(v.s))) add('sound', String(v.s), hap);
      if (v.note !== undefined) {
        const midi = typeof v.note === 'number' ? v.note : isNumber(String(v.note)) ? Number(v.note) : noteNameToMidi(String(v.note));
        if (midi === null || !Number.isFinite(midi)) add('note', String(v.note), hap);
        else if (midi < 16) add('low', String(v.note), hap);
        else if (midi > 127) add('high', String(v.note), hap);
      } else if (v.chord !== undefined && v.freq === undefined) add('voicing', String(v.chord), hap);
      else if (v.n !== undefined && v.freq === undefined && (v.s === undefined || known.isSynth(String(v.s)))) {
        const spot = spotOf(hap, String(v.n), code);
        const call = spot && callAround(ast, spot, ['n']);
        if (call) {
          const id = String(call.start);
          const entry = steps.get(id) ?? { values: new Set(), group: { kind: 'steps', text: String(v.n), value: v, spots: new Map([[id, { from: call.start, to: call.end }]]) } };
          entry.values.add(v.n);
          steps.set(id, entry);
        }
      }
      for (const [key, fn] of [['gain', 'gain'], ['cutoff', 'lpf'], ['room', 'room'], ['pan', 'pan'], ['speed', 'speed']]) {
        if (typeof v[key] === 'string' && !isNumber(v[key])) add(`number ${fn}`, v[key], hap);
      }
      if (Number(v.gain) > 5) add('loud', String(v.gain), hap);
      if (Number(v.cutoff) < 30) add('dull', String(v.cutoff), hap);
    }
  }
  // One number on its own can be anything; a row of them was meant to be a tune.
  for (const { values, group } of steps.values()) if (values.size > 1) groups.set(`steps ${groups.size}`, group);

  const mistakes: Mistake[] = [];
  for (const group of merged(groups)) mistakes.push(describe(group, code, ast, known));
  return { mistakes, events, loops };
}

/** note("0 2 4") is one mistake, not three. */
function merged(groups: Map<string, Group>): Group[] {
  const out: Group[] = [];
  for (const group of groups.values()) {
    const together = ['low', 'high', 'bare', 'voicing', 'dull', 'loud'].includes(group.kind) ? out.find((g) => g.kind === group.kind) : undefined;
    if (together) for (const [k, s] of group.spots) together.spots.set(k, s);
    else out.push(group);
  }
  return out;
}

/** Which of the places an event came from holds this word. */
function spotOf(hap: Hap, text: string, code: string): Spot | null {
  const places = hap.context?.locations ?? [];
  const at = (l: { start: number; end: number }) => code.slice(l.start, l.end);
  const hit = places.find((l) => at(l) === text) ?? places.find((l) => at(l).toLowerCase() === text.toLowerCase()) ?? places.find((l) => isNumber(at(l)) && Number(at(l)) === Number(text));
  return hit ? { from: hit.start, to: hit.end } : null;
}

/** The innermost call with one of these names whose brackets hold the spot. */
function callAround(ast: Node, spot: Spot, names: string[]): Node | undefined {
  let found: Node | undefined;
  visit(ast, (n) => {
    if (n.type === 'CallExpression' && names.includes(nameOf(n)?.name ?? '') && n.arguments.some((a: Node) => a.start <= spot.from && spot.to <= a.end)) found = n;
  });
  return found;
}

/** Values given as '...' or by a variable carry no place, so look for the text itself. */
function findText(text: string, ast: Node): Spot[] {
  const spots: Spot[] = [];
  visit(ast, (n) => {
    if (n.type === 'Literal' && (n.value === text || n.raw === text)) spots.push(typeof n.value === 'string' ? { from: n.start + 1, to: n.end - 1 } : { from: n.start, to: n.end });
  });
  return spots.slice(0, 1);
}

const swap = (spots: Spot[], text: string, more = ''): Fix => ({ label: `Change to ${text}${more}`, changes: spots.map((s) => ({ ...s, insert: text })) });
const titled = (name: string) => (PART_TITLES[name] ? `\`${name}\` (${PART_TITLES[name]})` : `\`${name}\``);

function describe(group: Group, code: string, ast: Node, known: Known): Mistake {
  let spots = [...group.spots.values()].sort((a, b) => a.from - b.from);
  if (!spots.length) spots = findText(group.text, ast);
  const make = (text: string, fixes: Fix[] = []): Mistake => ({ kind: group.kind.split(' ')[0], stops: false, spots, text, fixes: spots.length ? fixes : [] });
  const word = group.text;
  const first = spots[0];

  /** Swap the function around the word, if it is given nothing but this kind of word. */
  const rename = (from: string[], to: string, fits: (w: string) => boolean): Fix[] => {
    const call = first && callAround(ast, first, from);
    const arg = call && patternText(call.arguments[0], code);
    const id = call && nameOf(call);
    if (!arg || !id || !arg.text.split(/[\s[\]<>{},|]+/).map((w) => w.replace(/[*/!@:?(].*$/, '')).filter((w) => w && !/^[~\-_]$/.test(w)).every(fits)) return [];
    return [{ label: `Change ${id.name} to ${to}`, changes: [{ from: id.start, to: id.end, insert: to }] }];
  };

  switch (group.kind) {
    case 'sound':
      return sound(group, spots, make, rename, known);
    case 'bank': {
      const banks = known.banks();
      const inside = banks.filter((b) => word.length > 2 && b.toLowerCase().includes(word.toLowerCase().replace(/[\s_-]/g, '')));
      const near = (inside.length ? inside.sort((a, b) => a.length - b.length) : closest(word, banks, 2)).slice(0, 2);
      return make(`There is no drum machine called \`${word}\`, so this layer is silent. ${near.length ? `Did you mean ${orList(near)}?` : 'The Sounds tab lists them all, like `RolandTR909`.'}`, near.map((n) => swap(spots, n)));
    }
    case 'note': {
      if (known.hasSound(word)) return make(`${titled(word)} is a sound, not a note, so it can't set the pitch. Sounds go in \`s("...")\`.`, rename(['note'], 's', (w) => known.hasSound(w)));
      const plain = SOLFEGE[word.toLowerCase()] ?? (/^h/i.test(word) && isNoteName(`b${word.slice(1)}`) ? `b${word.slice(1)}` : undefined);
      const split = /^([a-g])(\d)([#b])$/i.exec(word);
      const right = plain ?? (split ? `${split[1]}${split[3]}${split[2]}` : undefined);
      return make(`\`${word}\` isn't a note, so it stays silent. Notes are the letters a to g, then \`#\` or \`b\` if you want, then a height from 1 to 7, like \`c3\` or \`eb4\`.`, right ? [swap(spots, right)] : []);
    }
    case 'low': {
      if (!isNumber(word)) return make(`\`${word}\` is too low to hear. The number is the height: \`c2\` is a deep bass, \`c4\` is in the middle.`);
      const call = first && callAround(ast, first, ['note']);
      const id = call && nameOf(call);
      const fixes = call && id ? [{ label: 'Count steps of a scale instead', changes: [{ from: id.start, to: id.end, insert: 'n' }, { from: call.end, to: call.end, insert: '.scale("C4:minor:pentatonic")' }] }] : [];
      return make(`Too low to hear. In \`note\`, a number is a key on a very long piano, where 60 is the middle. To count steps from a home note, use \`n\` with a scale.`, fixes);
    }
    case 'high':
      return make(`\`${word}\` is higher than speakers can play. ${isNumber(word) ? 'As a number, 60 is the middle of a piano and 84 is already high.' : 'The number is the height: `c4` is in the middle, `c6` is already high.'}`);
    case 'steps':
      return make("Every one of these plays the same note. `n` counts steps, and it needs a scale to count in.", [
        { label: 'Add a scale', changes: [{ from: first.to, to: first.to, insert: '.scale("C4:minor:pentatonic")' }] },
      ]);
    case 'voicing': {
      const call = first && callAround(ast, first, ['chord']);
      return make('This only names a chord. Add `.voicing()` to turn the name into notes you can hear.', call ? [{ label: 'Add .voicing()', changes: [{ from: call.end, to: call.end, insert: '.voicing()' }] }] : []);
    }
    case 'bare': {
      const note = isNoteName(word) && !known.hasSound(word);
      const fn = isNumber(word) ? 'n' : note ? 'note' : 's';
      let str: Node | undefined;
      if (first) visit(ast, (n) => void (patternText(n, code) && n.start <= first.from && first.to <= n.end && (str = n)));
      return make(`This is a pattern, but nothing says what to do with it, so it stays silent. Give it to \`s\` for sounds or \`note\` for notes.`, str ? [{ label: `Put it in ${fn}( )`, changes: [{ from: str.start, to: str.start, insert: `${fn}(` }, { from: str.end, to: str.end, insert: ')' }] }] : []);
    }
    case 'loud':
      return make(`This is ${word} times as loud as normal. \`gain\` is a factor: 1 is normal, .5 is quieter, and more than 2 distorts.`, Number(word) >= 10 && Number(word) <= 100 && first ? [swap(spots.filter((s) => code.slice(s.from, s.to) === code.slice(first.from, first.to)), String(Number(word) / 100))] : []);
    case 'dull':
      return make('`lpf` removes everything above this many hertz, and below 30 that is all of the sound. Useful values go from about 200 (dark) to 8000 (bright).');
    default:
      return make(`\`${group.kind.split(' ')[1]}\` needs a number, and \`${word}\` isn't one.`);
  }
}

function sound(group: Group, spots: Spot[], make: (text: string, fixes?: Fix[]) => Mistake, rename: (from: string[], to: string, fits: (w: string) => boolean) => Fix[], known: Known): Mistake {
  const word = group.text;
  const bank = group.value.bank as string | undefined;
  if (bank !== undefined) {
    if (known.isSynth(word)) return make(`\`${word}\` is a synth, not part of a drum machine, so with \`.bank("${bank}")\` it stays silent. Give it its own layer without \`.bank\`.`);
    const prefix = `${bank.toLowerCase()}_`;
    const parts = known.sounds().filter((s) => s.toLowerCase().startsWith(prefix)).map((s) => s.slice(prefix.length));
    if (parts.length) {
      const near = [...new Set([...likeSounds(word, known, 1), ...closest(word, parts)])].filter((p) => parts.includes(p));
      const has = parts.filter((p) => drumParts[p]).slice(0, 8);
      return make(`The \`${bank}\` drum machine has no \`${word}\`, so it stays silent. It has ${orList(has.length ? has : parts.slice(0, 8)).replace(' or ', ' and ')}.`, near.slice(0, 1).map((n) => swap(spots, n)));
    }
    return make(notLoaded(word));
  }

  if (isNumber(word)) return make(`\`s\` wants the name of a sound, like \`bd\`, and \`${word}\` is a number. Numbers go in \`n("...")\`.`);
  if (isNoteName(word)) return make(`\`${word}\` is a note, and \`s\` wants the name of a sound. Notes go in \`note("...")\`.`, rename(['s', 'sound'], 'note', isNoteName));
  if (/^[~-]+$/.test(word)) return make(`Each rest is one \`~\` on its own, with spaces around it.`, [swap(spots, [...word].map(() => '~').join(' '))]);

  // bd.sd, bd_sd: real names stuck together.
  const pieces = word.split(/[._#+-]+/).filter(Boolean);
  if (pieces.length > 1 && pieces.every((p) => known.hasSound(p))) return make(`Steps are separated by spaces, so \`${word}\` is read as one name.`, [swap(spots, pieces.join(' '))]);
  const numbered = /^([A-Za-z_]+?)_?(\d+)$/.exec(word);
  if (numbered && known.hasSound(numbered[1])) return make(`There is no sound \`${word}\`. To pick another variation of \`${numbered[1]}\`, put a \`:\` before the number.`, [swap(spots, `${numbered[1]}:${numbered[2]}`)]);

  if (!known.soundsLoaded) return make(notLoaded(word));
  const near = likeSounds(word, known);
  return near.length
    ? make(`There is no sound called \`${word}\`, so it stays silent. Did you mean ${near.map(titled).join(' or ')}?`, near.map((n) => swap(spots, n)))
    : make(`There is no sound called \`${word}\`, so it stays silent. The Sounds tab lists every sound you can use.`);
}

const notLoaded = (word: string) => `\`${word}\` is silent for now, because the recorded sounds haven't loaded. Check your internet connection. Synths like \`sawtooth\` play without it.`;
