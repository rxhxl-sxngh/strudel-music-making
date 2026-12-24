import { m } from '@strudel/mini';
import { closest, orList } from './names.ts';
import { nameOf, patternText, rootOf, visit, type Node } from './scan.ts';
import { STARTERS } from './syntax.ts';
import { plainText } from './text.ts';
import { notCalled } from './runtime.ts';
import type { Change, Fix, Known, Mistake, Spot } from './types.ts';

/*
 * Code that runs but doesn't do what it looks like, as far as the text alone
 * can tell: layers nobody hears, single quotes, 0,5 for 0.5.
 */

const warns = (kind: string, spots: Spot[], text: string, fixes: Fix[] = []): Mistake => ({ kind, stops: false, spots, text, fixes });
const at = (n: { start: number; end: number }): Spot => ({ from: n.start, to: n.end });

/** Lines like these set something up; they aren't sounds. */
const SETUP = new Set([
  'setcpm', 'setCpm', 'setcps', 'setCps', 'samples', 'all', 'each', 'hush', 'register', 'aliasBank', 'soundAlias', 'registerSound', 'setGainCurve', 'console',
  'initHydra', 'useRNG', 'setVoicingRange', 'addVoicings', 'registerVoicings', 'setDefaultVoicings', 'loadCsound', 'enableMotion', 'evalScope', 'setMaxPolyphony',
  'setDefault', 'setDefaultValue', 'setDefaultValues', 'resetDefaults', 'resetGlobalEffects', 'initAudio', 'tables', 'midimaps', 'defaultmidimap', 'silence',
]);

export function lint(code: string, ast: Node, known: Known): Mistake[] {
  return [...layers(code, ast, known), ...plainText(code, ast, false), ...calls(code, ast, known)];
}

// ---- layers nobody hears

function layers(code: string, ast: Node, known: Known): Mistake[] {
  const out: Mistake[] = [];
  const body = ast.body as Node[];
  const made = new Map<string, Node>();
  for (const st of body) {
    if (st.type === 'VariableDeclaration') for (const d of st.declarations) if (d.id.name && d.init) made.set(d.id.name, d.init);
  }

  /** Does this line make sound events, and does it already name itself with .p("drums")? */
  const read = (e: Node, depth = 0): 'pattern' | 'named' | null => {
    if (depth > 5) return null;
    let named = false;
    for (let n = e; ; n = n.type === 'CallExpression' ? n.callee : n.object) {
      if (n.type === 'MemberExpression' && /^([pd]\d?)$/.test(nameOf(n)?.name ?? '')) named = true;
      if (n.type !== 'CallExpression' && n.type !== 'MemberExpression') break;
    }
    if (named) return 'named';
    const root = rootOf(e);
    if (patternText(root, code)) return 'pattern';
    if (root.type !== 'CallExpression' && root.type !== 'Identifier') return null;
    const name = nameOf(root)?.name;
    if (!name || SETUP.has(name)) return null;
    const init = made.get(name);
    if (init) return root.type === 'Identifier' ? read(init, depth + 1) : null;
    return known.isGlobal(name) ? 'pattern' : null;
  };

  const labels = body.filter((st) => st.type === 'LabeledStatement');
  let hasNames = labels.length > 0;
  let loose: Node[] = [];
  for (const st of body) {
    if (st.type !== 'ExpressionStatement') continue;
    const kind = read(st.expression);
    if (kind === 'named') hasNames = true;
    if (kind === 'pattern') loose.push(st);
  }

  // A line that starts with lpf(800) lost its dot; it was meant to go with the line above.
  const undotted = loose.filter((st) => {
    const i = body.indexOf(st);
    const root = rootOf(st.expression);
    const name = root.type === 'CallExpression' ? nameOf(root)?.name : undefined;
    const before = body[i - 1];
    const gap = before && code.slice(before.end, st.start);
    const follows = before && (labels.includes(before) || loose.includes(before)) && /^\s*$/.test(gap) && !/\n\s*\n/.test(gap) && code[before.end - 1] !== ';';
    if (!name || !follows || !known.isMethod(name)) return false;
    // .s() is chained as often as it starts a line, so there the indent decides.
    return !STARTERS.has(name) || (/\n[ \t]+$/.test(gap) && !/^[ \t]/.test(lineOf(code, before.start)));
  });
  if (undotted.length) {
    loose = loose.filter((st) => !undotted.includes(st));
    const names = undotted.map((st) => nameOf(rootOf(st.expression))!);
    out.push(warns('dot', names.map(at), `${names.length > 1 ? 'These lines are' : 'This line is'} not connected to the one above. Start ${names.length > 1 ? 'them' : 'it'} with a dot: \`.${names[0].name}(...)\`.`, [
      { label: names.length > 1 ? 'Add the dots' : 'Add the dot', changes: names.map((n) => ({ from: n.start, to: n.start, insert: '.' })) },
    ]));
  }

  // Without names, Strudel plays what the last line gives it. With names, only those.
  const last = body.at(-1);
  const silent = loose.filter((st) => hasNames || (st !== last && !(undotted.includes(last!) && st === loose.at(-1))));
  const uncalled = silent.length || loose.length ? loose.map((st) => notCalled(st.expression, known)).filter((x) => !!x) : [];
  for (const u of uncalled) out.push(warns('call', [u.at], u.text, u.fixes));
  if (silent.length) {
    const add: Change[] = loose.map((st) => ({ from: st.start, to: st.start, insert: '$: ' }));
    const lines = silent.length === 1 ? 'This line is silent' : `These ${silent.length} lines are silent`;
    const why = hasNames
      ? `${lines}. In a song with named layers, every layer needs a name or \`$:\` in front.`
      : last === loose.at(-1)
        ? `${lines}: without names, only the last line plays. Put \`$:\` in front of each line to hear them together.`
        : `${lines}, because the code ends with something else. Put \`$:\` in front to make it a layer.`;
    out.push(warns('layer', silent.map((st) => at(rootOf(st.expression))), why, [{ label: add.length > 1 ? 'Add $: to each' : 'Add $:', changes: add }]));
  }

  const byName = new Map<string, Node[]>();
  for (const st of labels) byName.set(st.label.name, [...(byName.get(st.label.name) ?? []), st.label]);
  for (const [name, same] of byName) {
    if (name.includes('$') || name.startsWith('_') || name.endsWith('_') || same.length < 2) continue;
    let k = 2;
    const free = () => {
      while (byName.has(`${name}${k}`)) k++;
      return `${name}${k++}`;
    };
    const changes = same.slice(1).map((l) => ({ from: l.start, to: l.end, insert: free() }));
    out.push(warns('twice', same.map(at), `${same.length === 2 ? 'Two' : same.length} layers are called \`${name}\`, so only the last one plays. Give each its own name.`, [
      { label: changes.length === 1 ? `Rename the second to ${changes[0].insert}` : 'Number them', changes },
    ]));
  }

  const others = labels.filter((l) => !/^S/.test(l.label.name));
  const solo = labels.filter((l) => /^S[a-z]/.test(l.label.name));
  if (solo.length && others.length) {
    out.push(warns('solo', solo.map((l) => at(l.label)), `A name that starts with a capital S means solo, so every other layer is silent. Write it in lowercase to hear them all.`, [
      { label: `Change to ${solo.map((l) => l.label.name.toLowerCase()).join(', ')}`, changes: solo.map((l) => ({ from: l.label.start, to: l.label.end, insert: l.label.name.toLowerCase() })) },
    ]));
  }
  return out;
}

function lineOf(code: string, pos: number): string {
  const from = code.lastIndexOf('\n', pos - 1) + 1;
  const to = code.indexOf('\n', pos);
  return code.slice(from, to < 0 ? undefined : to);
}

// ---- functions given something they can't use

const TAKES_PATTERN = new Set(['s', 'sound', 'note', 'n', 'freq', 'struct', 'mask', 'chord', 'bank', 'gain', 'lpf', 'hpf', 'pan', 'room', 'delay', 'speed', 'fast', 'slow', 'euclid', 'decay', 'attack', 'release', 'sustain', 'crush', 'add', 'vowel']);
const TAKES_FUNCTION = new Set(['jux', 'every', 'firstOf', 'lastOf', 'sometimes', 'sometimesBy', 'often', 'rarely', 'almostNever', 'almostAlways', 'always', 'someCycles', 'superimpose', 'off', 'layer', 'chunk', 'within', 'when', 'juxBy']);
const ONE_NUMBER = new Set(['gain', 'room', 'pan', 'delay', 'speed', 'fast', 'slow', 'decay', 'attack', 'release', 'sustain', 'crush', 'shape', 'postgain', 'velocity', 'legato', 'clip', 'delayfeedback', 'delaytime', 'roomsize', 'lpq', 'hpq', 'distort']);

function calls(code: string, ast: Node, known: Known): Mistake[] {
  const out: Mistake[] = [];
  visit(ast, (node) => {
    if (node.type !== 'CallExpression') return;
    const id = nameOf(node);
    if (!id) return;
    const args = node.arguments as Node[];
    const [first, second] = args;
    const quoted = (n: Node | undefined) => n?.type === 'Literal' && typeof n.value === 'string';

    if (TAKES_PATTERN.has(id.name)) {
      const plain = args.filter((a) => quoted(a) && code[a.start] === "'" && /[\s*<>[\]~,]/.test(a.value.trim()) && !a.value.includes('"'));
      if (plain.length) {
        out.push(warns('quotes', plain.map(at), "Single quotes make plain text, so this isn't split into steps. Patterns need double quotes.", [
          { label: 'Use double quotes', changes: plain.flatMap((a) => [{ from: a.start, to: a.start + 1, insert: '"' }, { from: a.end - 1, to: a.end, insert: '"' }]) },
        ]));
      }
    }
    const fn = args.at(-1);
    if (TAKES_FUNCTION.has(id.name) && fn && quoted(fn)) {
      const text = String(fn.value).trim();
      const bare = /^[a-z]\w*$/i.test(text) && known.isGlobal(text);
      out.push(warns('quotes', [at(fn)], `\`${id.name}\` wants a function here, and functions go without quotes.`, bare ? [{ label: `Change to ${text}`, changes: [{ ...at(fn), insert: text }] }] : []));
    }
    if (ONE_NUMBER.has(id.name) && args.length === 2 && first.type === 'Literal' && second.type === 'Literal' && /^\d$/.test(first.raw) && /^\d+$/.test(second.raw)) {
      const number = `${first.raw}.${second.raw}`;
      out.push(warns('comma', [{ from: first.start, to: second.end }], `This is two numbers, ${first.raw} and ${second.raw}. Decimals are written with a dot.`, [{ label: `Change to ${number}`, changes: [{ from: first.start, to: second.end, insert: number }] }]));
    }
    tempo(id.name, first, args, node, out);
    if (id.name === 'scale') scales(first, code, known, out);
    if (id.name === 'chord') chords(first, code, known, out);
  });
  return out;
}

/** Tempos nobody asks for on purpose: a loop is a bar, and these are several bars a second. */
function tempo(name: string, arg: Node | undefined, args: Node[], call: Node, out: Mistake[]) {
  if (args.length !== 1 || arg?.type !== 'Literal' || typeof arg.value !== 'number') return;
  const perMinute = /^setcpm$/i.test(name) ? arg.value : /^setcps$/i.test(name) ? arg.value * 60 : null;
  if (perMinute === null) return;
  if (perMinute === 0) {
    out.push(warns('tempo', [at(arg)], 'At a tempo of 0 the song stands still.', [{ label: 'Change to setcpm(120/4)', changes: [{ ...at(call), insert: 'setcpm(120/4)' }] }]));
  } else if (perMinute >= 90) {
    const bpm = arg.value;
    out.push(warns('tempo', [at(arg)], `This plays ${bpm} whole bars per ${/s$/.test(name) ? 'second' : 'minute'}. For ${bpm} BPM with four beats in a bar, divide by 4.`, [
      { label: `Change to setcpm(${bpm}/4)`, changes: [{ ...at(call), insert: `setcpm(${bpm}/4)` }] },
    ]));
  }
}

interface Value {
  text: string;
  spot: Spot;
}

/** Every value a pattern string goes through, with its place in the code. */
function valuesOf(arg: Node | undefined, code: string): Value[] {
  if (!arg) return [];
  if (arg.type === 'Literal' && typeof arg.value === 'string' && code[arg.start] === "'") {
    return [{ text: arg.value, spot: { from: arg.start + 1, to: arg.end - 1 } }];
  }
  const str = patternText(arg, code);
  if (!str || str.text.length > 400) return [];
  const found = new Map<string, Value>();
  let haps: any[];
  try {
    haps = m(str.text, arg.start).queryArc(0, 16);
  } catch {
    return []; // A pattern that can't be read is explained where it stops the code.
  }
  for (const hap of haps) {
    const text = (Array.isArray(hap.value) ? hap.value.flat().join(' ') : String(hap.value)).trim();
    const places = (hap.context?.locations ?? []) as { start: number; end: number }[];
    const spot = places.length ? { from: Math.min(...places.map((l) => l.start)), to: Math.max(...places.map((l) => l.end)) } : { from: str.from, to: str.to };
    if (!found.has(text)) found.set(text, { text, spot });
  }
  return [...found.values()];
}

function scales(arg: Node | undefined, code: string, known: Known, out: Mistake[]) {
  if (!arg) return;
  const str = patternText(arg, code);
  const words = str?.text.trim().split(/\s+/) ?? [];
  if (str && words.length > 1 && !/[<>[\]{}]/.test(str.text) && known.isScale(str.text.trim().replace(/[\s:]+/g, ' '))) {
    const right = str.text.trim().replace(/[\s:]+/g, ':');
    out.push(warns('scale', [{ from: str.from, to: str.to }], 'A space starts a new step, so this is read as two different scales. Join the words of a scale with `:`.', [{ label: `Change to ${right}`, changes: [{ from: str.from, to: str.to, insert: right }] }]));
    return;
  }
  for (const { text, spot } of valuesOf(arg, code)) {
    if (known.isScale(text)) continue;
    const m = /^([A-Ga-g][#b]*-?\d?)\s+(.+)$/.exec(text);
    const written = code.slice(spot.from, spot.to);
    // Only offer a swap when the text sits there in one piece, not spread over < >.
    const whole = written.replaceAll(':', ' ') === text;
    if (!m) {
      const sc = /^(\S+)\s+(.+)$/.exec(text);
      if (/^[A-Ga-g][#b]*-?\d?$/.test(text)) {
        out.push(warns('scale', [spot], `\`${text}\` is only the home note. A scale also needs its kind, like \`${text}:minor\`.`, whole ? [{ label: `Change to ${text}:minor`, changes: [{ ...spot, insert: `${text}:minor` }] }] : []));
      } else if (sc && known.isScale(`C ${sc[2]}`)) {
        out.push(warns('scale', [spot], `\`${sc[1]}\` isn't a note a scale can start on, so this layer is silent. Notes go from a to g, like \`c4:${sc[2].replaceAll(' ', ':')}\`.`));
      } else out.push(warns('scale', [spot], `Strudel doesn't know the scale \`${text.replaceAll(' ', ':')}\`, so this layer is silent. Try \`C4:minor\` or \`C4:major:pentatonic\`.`));
      continue;
    }
    const near = closest(m[2], ['minor', 'major', 'minor pentatonic', 'major pentatonic', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'blues', ...known.scales()], 1).map((n) => `${m[1]}:${n.replaceAll(' ', ':')}`);
    out.push(warns('scale', [spot], `Strudel doesn't know the scale \`${text.replaceAll(' ', ':')}\`, so this layer is silent. ${near.length ? `Did you mean ${orList(near)}?` : 'Try `minor`, `major` or `minor:pentatonic` after the note.'}`, whole ? near.map((n) => ({ label: `Change to ${n}`, changes: [{ ...spot, insert: n }] })) : []));
  }
}

const CHORD_WORDS: [RegExp, string][] = [
  [/^(min|minor|mi)$/i, 'm'], [/^(maj|major|ma)$/i, ''], [/^(min|minor|mi)7$/i, 'm7'], [/^(maj|major|ma)7$/i, '^7'], [/^M7$/, '^7'],
  [/^(min|minor|mi)9$/i, 'm9'], [/^(maj|major|ma)9$/i, '^9'], [/^(dim|diminished)$/i, 'o'], [/^(dim|diminished)7$/i, 'o7'], [/^(aug|\+)$/i, 'aug'], [/^sus$/i, 'sus4'],
];

/** The name Strudel uses for a chord written some other way, like Cmin7 or am. */
export function rightChord(text: string, known: Known): string | null {
  const m = /^([A-Ga-g])([#b]?)(.*)$/.exec(text);
  if (!m) return null;
  const root = m[1].toUpperCase() + m[2];
  const kinds = [m[3], ...CHORD_WORDS.filter(([re]) => re.test(m[3])).map(([, kind]) => kind)];
  return kinds.map((k) => root + k).find((c) => known.isChord(c)) ?? null;
}

function chords(arg: Node | undefined, code: string, known: Known, out: Mistake[]) {
  const wrong = valuesOf(arg, code).filter(({ text }) => !/^[-~]$/.test(text) && !known.isChord(text));
  for (const { text, spot } of wrong) {
    const right = rightChord(text, known);
    const why = right
      ? `Strudel writes the chord \`${text}\` as \`${right}\`. As it is, it stays silent.`
      : `Strudel doesn't know the chord \`${text}\`, so it stays silent. Chords start with a capital letter from A to G, like \`C\`, \`Am\` or \`F^7\`.`;
    out.push(warns('chord', [spot], why, right && code.slice(spot.from, spot.to) === text ? [{ label: `Change to ${right}`, changes: [{ ...spot, insert: right }] }] : []));
  }
}
