import { parse } from 'acorn';
import { layerAt, parseLayers, type Layer } from '../layers/parseLayers.ts';
import { keyOfCode, tonic, withoutComments, type Key } from '../key/songKey.ts';
import { drumParts, type Machine, type Role, type Sound } from './catalog.ts';

/**
 * Decides what "insert" means for a sound, given the code and the cursor:
 *
 * - cursor in an s("...") pattern: swap the sound under the cursor
 * - cursor in a melody whose instrument is a single name: swap the instrument
 * - otherwise: add a new layer with a rhythm that suits the sound
 *
 * and for a whole drum machine: put .bank("...") on the drum layers.
 *
 * Pure functions, so the browser can show the plan before you press the button.
 */

export interface Change {
  from: number;
  to: number;
  insert: string;
}

export interface Plan {
  kind: 'replace' | 'insert' | 'layer' | 'kit';
  /** Sorted, non-overlapping. */
  changes: Change[];
  /** What to select afterwards, as offsets into the new code. */
  select: { from: number; to: number };
  /** Button label, e.g. "Swap sd for cp". */
  label: string;
  note?: string;
}

/** The sound names inside a pattern string, skipping rests, operators and Euclid numbers. */
interface Atom {
  from: number;
  to: number;
  /** Name without its :variation. */
  name: string;
}

interface SoundCall {
  /** Offsets of the string's contents. */
  from: number;
  to: number;
  /** Offset just after the call's closing paren. */
  callEnd: number;
  text: string;
}

function soundCalls(code: string, from = 0, to = code.length): SoundCall[] {
  const out: SoundCall[] = [];
  const re = /(?<![\w$])(?:s|sound)\(\s*(["`])([^"`]*)\1\s*\)/g;
  const clean = withoutComments(code);
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    if (m.index < from || m.index >= to) continue;
    const start = m.index + m[0].indexOf(m[1]) + 1;
    out.push({ from: start, to: start + m[2].length, callEnd: m.index + m[0].length, text: m[2] });
  }
  return out;
}

/** Is the innermost open bracket a Euclid call or the argument of an operator? */
function inNumberBracket(before: string): boolean {
  const open: boolean[] = [];
  for (let i = 0; i < before.length; i++) {
    if ('[<{('.includes(before[i])) open.push(before[i] === '(' || /[*/!@%:?]/.test(before[i - 1] ?? ' '));
    else if (']>})'.includes(before[i])) open.pop();
  }
  return open.includes(true);
}

function atomsOf(call: SoundCall): Atom[] {
  const out: Atom[] = [];
  // A name starts the string or follows a separator; after an operator it's a number.
  const re = /(^|[\s[\]<>{}(),|])([A-Za-z0-9_][\w.]*)(:\d+)?/g;
  for (let m = re.exec(call.text); m; m = re.exec(call.text)) {
    const start = m.index + m[1].length;
    const before = call.text.slice(0, start);
    // Skip numbers: Euclid arguments and alternating speeds like hh*<8 12>.
    if (/^\d+(\.\d+)?$/.test(m[2]) && inNumberBracket(before)) continue;
    if (m[2] === '_') continue;
    out.push({ from: call.from + start, to: call.from + start + m[2].length + (m[3]?.length ?? 0), name: m[2] });
  }
  return out;
}

const bankIn = (text: string) => /\.bank\(\s*(["'`])([^"'`]*)\1\s*\)/.exec(withoutComments(text));

function layerContaining(layers: Layer[], pos: number): Layer | undefined {
  return layers[layerAt(layers, pos)] ?? layers.find((l) => pos === l.end);
}

function finish(plan: Omit<Plan, 'select'>, selectIn: number, offset: number, length: number): Plan {
  // Shift the selection by the changes that come before the one it's in.
  let from = plan.changes[selectIn].from + offset;
  for (let i = 0; i < selectIn; i++) from += plan.changes[i].insert.length - (plan.changes[i].to - plan.changes[i].from);
  return { ...plan, select: { from, to: from + length } };
}

const LABELS: Record<Role, string> = {
  kick: 'kick',
  snare: 'clap',
  hat: 'hats',
  openhat: 'openhat',
  perc: 'perc',
  cymbal: 'crash',
  loop: 'break',
  bass: 'bass',
  melodic: 'melody',
  pad: 'chords',
  voice: 'voice',
  fx: 'fx',
  noise: 'noise',
};

export function freeLabel(code: string, base: string): string {
  // `break` is a reserved word, so it can't be a label.
  if (base === 'break') base = 'breaks';
  let name = base;
  for (let i = 2; new RegExp(`^[ \\t]*_?${name}_?\\s*:`, 'm').test(code); i++) name = `${base}${i}`;
  return name;
}

/** The first scale used in the code, or else the song's key, so a new melody fits in. */
function songScale(code: string, picked?: Key): { root: string; mode: string } {
  const m = /\.scale\(\s*["'`]([A-Ga-g][b#]?)\d?:([a-z:]+)["'`]/.exec(withoutComments(code));
  if (m) return { root: m[1], mode: m[2] };
  const key = picked ?? keyOfCode(code)?.key;
  return key ? { root: tonic(key), mode: key.mode === 'major' ? 'major:pentatonic' : 'minor:pentatonic' } : { root: 'C', mode: 'minor:pentatonic' };
}

/** A new layer's expression, and where the sound's name sits in it. */
function layerCode(code: string, sound: Sound, ref: string, key?: Key): string {
  const s = sound.bank ? `${sound.part}${ref.slice(sound.name.length)}` : ref;
  const bank = sound.bank ? `.bank("${sound.bank}")` : '';
  const { root, mode } = songScale(code, key);
  if (sound.role === 'bass' || sound.role === 'melodic' || sound.role === 'pad') {
    // Plain sample folders treat C2 as "as recorded"; everything else is a real pitch.
    const recorded = !sound.pitched;
    const oct = recorded ? 2 : sound.role === 'bass' ? 2 : 4;
    const shape = sound.category === 'synths' ? '.lpf(1200).decay(.2).sustain(.2)' : '';
    if (sound.role === 'pad') return `n("<[0,2,4] [1,3,5]>").scale("${root}${Math.min(oct, 3)}:${mode}")\n  .s("${s}").gain(.5)`;
    const notes = sound.role === 'bass' ? '<0 0 2 1>*4' : '0 2 4 2';
    return `n("${notes}").scale("${root}${oct}:${mode}")\n  .s("${s}")${shape}.gain(.7)`;
  }
  const rhythm: Partial<Record<Role, string>> = {
    kick: `${s}*4`,
    snare: `- ${s} - ${s}`,
    hat: `${s}*8`,
    openhat: `[- ${s}]*4`,
    perc: `${s}(3,8)`,
    noise: `${s}*8`,
  };
  const shape = sound.role === 'noise' ? '.decay(.04).sustain(0).gain(.4)' : '.gain(.8)';
  return `s("${rhythm[sound.role] ?? s}")${bank}${shape}`;
}

/**
 * Once any labelled layer exists, Strudel ignores a bare expression, so adding
 * a layer to unlabelled code must label what is already there.
 */
function labelBareCode(code: string): Change[] {
  if (parseLayers(code).kind === 'labels') return [];
  try {
    const { body } = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true });
    const last = body[body.length - 1];
    if (last?.type !== 'ExpressionStatement') return [];
    // setcpm(...) and friends set things up; they aren't the song.
    if (/^(?:await\s+)?(?:setcpm|setcps|samples|hush|aliasBank|register)\b/i.test(code.slice(last.start, last.end))) return [];
    return [{ from: last.start, to: last.start, insert: '$: ' }];
  } catch {
    return [];
  }
}

export function newLayer(code: string, label: string, body: string, selectText: string, buttonLabel: string, note?: string, comment?: string): Plan {
  const end = code.replace(/\s+$/, '').length;
  const lead = (end ? '\n\n' : '') + (comment ? `${comment}\n` : '');
  const changes = [...labelBareCode(code), { from: end, to: code.length, insert: `${lead}${label}: ${body}\n` }];
  const at = changes[changes.length - 1].insert.indexOf(selectText, lead.length + label.length);
  return finish({ kind: 'layer', changes, label: buttonLabel, note }, changes.length - 1, at, selectText.length);
}

export function planSound(code: string, caret: number, sound: Sound, variation = 0, key?: Key): Plan {
  const suffix = variation ? `:${variation}` : '';
  const full = sound.name + suffix;
  const { layers } = parseLayers(code);
  const layer = layerContaining(layers, caret);
  const bank = layer ? bankIn(layer.text)?.[2] : undefined;

  // Inside a layer with .bank(X), every name is looked up as X_name.
  let ref: string | null = full;
  if (bank) ref = sound.bank?.toLowerCase() === bank.toLowerCase() ? sound.part + suffix : null;

  if (ref !== null) {
    const call = soundCalls(code).find((c) => caret >= c.from && caret <= c.to);
    if (call) {
      const atoms = atomsOf(call);
      const chunk = /[^\s[\]<>{}(),|]*$/.exec(code.slice(call.from, caret))![0];
      const chunkStart = caret - chunk.length;
      const rest = code[chunkStart] === '-' || code[chunkStart] === '~' ? { from: chunkStart, to: chunkStart + 1, name: 'rest' } : null;
      // On an operator or a Euclid number, the sound meant is the one before it.
      const inside = chunk || /[^\s\]>})]/.test(code[caret] ?? ' ') || caret > 0 && code[caret - 1] === ')';
      const atom = atoms.find((a) => caret >= a.from && caret <= a.to) ?? (caret < call.to || chunk ? rest : null) ?? (inside ? atoms.filter((a) => a.to <= caret).pop() : undefined);
      if (atom && caret <= call.to) {
        const old = code.slice(atom.from, atom.to);
        return finish(
          { kind: 'replace', changes: [{ from: atom.from, to: atom.to, insert: ref }], label: atom.name === 'rest' ? `Fill the rest with ${ref}` : `Swap ${old} for ${ref}` },
          0,
          0,
          ref.length,
        );
      }
      const before = caret > call.from && !/[\s[<{(]/.test(code[caret - 1]) ? ' ' : '';
      const after = caret < call.to && !/[\s\]>})]/.test(code[caret]) ? ' ' : '';
      return finish({ kind: 'insert', changes: [{ from: caret, to: caret, insert: before + ref + after }], label: `Add ${ref} at the cursor` }, 0, before.length, ref.length);
    }

    const tonal = sound.role === 'bass' || sound.role === 'melodic' || sound.role === 'pad';
    if (layer && tonal && /\b(?:n|note|chord|freq)\(/.test(layer.text)) {
      const calls = soundCalls(code, layer.start, layer.end);
      const atoms = calls.length === 1 ? atomsOf(calls[0]) : [];
      if (atoms.length === 1 && calls[0].text.trim() === code.slice(atoms[0].from, atoms[0].to)) {
        const old = code.slice(atoms[0].from, atoms[0].to);
        return finish({ kind: 'replace', changes: [{ from: atoms[0].from, to: atoms[0].to, insert: ref }], label: `Swap ${old} for ${ref} in ${layer.name}` }, 0, 0, ref.length);
      }
    }
  }

  const label = freeLabel(code, LABELS[sound.role]);
  const body = layerCode(code, sound, full, key);
  const shown = sound.bank ? sound.part + suffix : full;
  return newLayer(code, label, body, shown, `Add as a new layer: ${label}`);
}

/** Names from the plain sample pack that drum machines call something else. */
const KIT_ALIAS: Record<string, string> = { sn: 'sd', rs: 'rim', rm: 'rim', ho: 'oh', hc: 'hh', '808bd': 'bd', '808sd': 'sd', '808oh': 'oh', '808hc': 'hh', clubkick: 'bd', popkick: 'bd', realclaps: 'cp' };

export function planKit(code: string, caret: number, machine: Machine): Plan {
  const has = new Set(machine.parts.map((p) => p.part!));
  const { layers } = parseLayers(code);
  const drumCall = (l: Layer): { call: SoundCall; atoms: Atom[] } | null => {
    for (const call of soundCalls(code, l.start, l.end)) {
      const atoms = atomsOf(call);
      if (atoms.length && atoms.every((a) => drumParts[a.name] || KIT_ALIAS[a.name])) return { call, atoms };
    }
    return null;
  };
  const drums = layers.map((layer) => ({ layer, found: drumCall(layer) })).filter((d) => d.found);
  const here = layerContaining(layers, caret);
  const target = drums.filter((d) => d.layer === here);
  const use = target.length ? target : drums;

  if (!use.length) {
    const pick = (...options: string[]) => options.find((p) => has.has(p));
    const kick = pick('bd', 'lt');
    const back = pick('sd', 'cp', 'rim');
    const hats = pick('hh', 'oh', 'sh', 'cb');
    const lines = [kick && `${kick}*4`, back && `- ${back} - ${back}`, hats && `${hats}*8`].filter(Boolean);
    const pattern = lines.length ? lines.join(', ') : `${machine.parts[0].part}*4`;
    const label = freeLabel(code, 'drums');
    return newLayer(code, label, `s("${pattern}")\n  .bank("${machine.id}").gain(.8)`, machine.id, `Add a ${machine.title} beat`);
  }

  const changes: Change[] = [];
  const missing = new Set<string>();
  let bankChange = -1;
  let bankOffset = 0;
  for (const { layer, found } of use) {
    const { call, atoms } = found!;
    for (const a of atoms) {
      const part = drumParts[a.name] ? a.name : KIT_ALIAS[a.name];
      if (part !== a.name) changes.push({ from: a.from, to: a.from + a.name.length, insert: part });
      if (!has.has(part)) missing.add(part);
    }
    const old = bankIn(layer.text);
    if (bankChange < 0) bankChange = changes.length;
    if (old) {
      const at = layer.start + old.index + old[0].indexOf(old[1]) + 1;
      if (bankChange === changes.length) bankOffset = 0;
      changes.push({ from: at, to: at + old[2].length, insert: machine.id });
    } else {
      if (bankChange === changes.length) bankOffset = '.bank("'.length;
      changes.push({ from: call.callEnd, to: call.callEnd, insert: `.bank("${machine.id}")` });
    }
  }
  const anchor = changes[bankChange];
  changes.sort((a, b) => a.from - b.from);
  const names = use.map((u) => u.layer.name).join(', ');
  const quiet = [...missing].map((p) => `${p} (${drumParts[p]?.title ?? p})`).join(', ');
  return finish(
    {
      kind: 'kit',
      changes,
      label: `Use ${machine.title} on ${names}`,
      note: quiet ? `This machine has no ${quiet}, so that part will be silent.` : undefined,
    },
    changes.indexOf(anchor),
    bankOffset,
    machine.id.length,
  );
}

/** Apply a plan to plain text (the editor applies the same changes itself). */
export function applyPlan(code: string, plan: Plan): string {
  let out = code;
  for (const c of [...plan.changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}
