import { layerAt, parseLayers, type Layer } from '../layers/parseLayers.ts';
import { arrayComment, literalsOf, moveSong, pitchName, tonic, type Key, type Literal } from '../key/songKey.ts';
import { freeLabel, newLayer, type Change, type Plan } from '../sounds/insert.ts';
import { moveChord, parseChord, readLoop, writeIndexes, writeLoop, type Bars } from './theory.ts';

/*
 * What the Chords panel writes. If the song already has a chord part, its
 * chords are swapped and everything else about the part stays. Otherwise a new
 * layer is added. Uses the same Plan as the sound browser, so the editor
 * applies both the same way.
 */

export interface Rhythm {
  id: string;
  label: string;
  code: string;
}

export const RHYTHMS: Rhythm[] = [
  { id: 'held', label: 'held', code: '' },
  { id: 'beats', label: 'on every beat', code: '.struct("x*4")' },
  { id: 'offbeat', label: 'between the beats', code: '.struct("[~ x]*4")' },
  { id: 'groove', label: '3 hits over 8', code: '.struct("x(3,8)")' },
  { id: 'arp', label: 'one note at a time', code: '.arp("0 1 2 3 4 3 2 1")' },
];

export interface ChordSound {
  id: string;
  label: string;
  code: string;
}

export const SOUNDS: ChordSound[] = [
  { id: 'gm_epiano1', label: 'electric piano', code: '.s("gm_epiano1").gain(.5).room(.4)' },
  { id: 'piano', label: 'piano', code: '.s("piano").gain(.5).room(.3)' },
  { id: 'gm_pad_warm', label: 'warm pad', code: '.s("gm_pad_warm").gain(.45).room(.6)' },
  { id: 'triangle', label: 'soft synth', code: '.s("triangle").attack(.02).release(.3).gain(.35).room(.5)' },
  { id: 'sawtooth', label: 'bright synth', code: '.s("sawtooth").lpf(1400).attack(.02).release(.2).gain(.2).room(.4)' },
];

export interface Choice {
  key: Key;
  chords: string[];
  bars: Bars;
  rhythm: string;
  sound: string;
  /** Write chord names, or indexes into the scale. */
  as: 'names' | 'indexes';
  bass: boolean;
}

/** Lowest comfortable bass note for a chord, e.g. a1 for Am: between F1 and E2. */
export function bassNote(symbol: string, key: Key): string {
  const root = parseChord(symbol)!.root;
  const name = pitchName(root, key);
  return name[0].toLowerCase() + name.slice(1) + (root >= 5 ? 1 : 2);
}

const bassLoop = (c: Choice) => writeLoop(c.chords.map((s) => bassNote(s, c.key)), c.bars);

/** The progression as indexes, or null when a chord in it can't be written that way. */
function indexLoop(c: Choice): string | null {
  const parts = c.chords.map((s) => writeIndexes(s, c.key));
  return parts.includes(null) ? null : writeLoop(parts as string[], c.bars);
}

/** The chord part alone, without a label. This is also what the preview plays. */
export function chordBody(c: Choice): string {
  const rhythm = RHYTHMS.find((r) => r.id === c.rhythm) ?? RHYTHMS[0];
  const sound = SOUNDS.find((s) => s.id === c.sound) ?? SOUNDS[0];
  const indexes = c.as === 'indexes' ? indexLoop(c) : null;
  const notes = indexes ? `n("${indexes}").scale("${tonic(c.key)}3:${c.key.mode}")` : `chord("${writeLoop(c.chords, c.bars)}").voicing()`;
  return `${notes}${rhythm.code}\n  ${sound.code}`;
}

export const bassBody = (c: Choice) =>
  `note("${bassLoop(c)}").struct("x ~ [~ x] ~")\n  .s("sawtooth").lpf(500).decay(.3).sustain(.3).gain(1)`;

// ---- the parts already in the song

interface Part {
  layer: Layer;
  lit: Literal;
  scale?: Literal;
}

const INDEX_CHORDS = /^<\s*(\[\d+[#b]?(,\d+[#b]?){2,}\](!\d+)?\s*)+>(\/2|\*2)?$/;

function layersOf(code: string): Layer[] {
  const { layers } = parseLayers(code);
  if (layers.length) return layers;
  return [{ key: '', name: 'your chords', nameGuessed: true, start: 0, end: code.length, text: code, mutedInCode: false }];
}

function chordPart(code: string, layer: Layer): Part | null {
  const named = literalsOf(code, 'chord', layer.start, layer.end);
  if (named.length === 1 && readLoop(named[0].text)) return { layer, lit: named[0] };
  const numbered = literalsOf(code, 'n', layer.start, layer.end).filter((l) => INDEX_CHORDS.test(l.text));
  const scales = literalsOf(code, 'scale', layer.start, layer.end);
  return !named.length && numbered.length === 1 && scales.length === 1 ? { layer, lit: numbered[0], scale: scales[0] } : null;
}

/** The chord part to work on: the one at the cursor, or else the first. */
export function findChords(code: string, caret: number): Part | null {
  const layers = layersOf(code);
  const here = layers[layerAt(layers, caret)] ?? layers.find((l) => l.end === caret);
  return (here && chordPart(code, here)) ?? layers.map((l) => chordPart(code, l)).find((p) => p) ?? null;
}

/** A bass that plays one written note per chord, so it can follow new chords. */
function findBass(code: string): { part: Part | null; exists: boolean } {
  const basses = layersOf(code).filter((l) => /bass/i.test(l.name) || /\.(?:s|sound)\(\s*["'`][^"'`]*bass/.test(l.text));
  for (const layer of basses) {
    const notes = literalsOf(code, 'note', layer.start, layer.end);
    if (notes.length === 1 && /^<\s*([a-gA-G][b#]?\d(!\d+)?\s*)+>(\/2|\*2)?$/.test(notes[0].text)) return { part: { layer, lit: notes[0] }, exists: true };
  }
  return { part: null, exists: basses.length > 0 };
}

/** The song's own progression, when it is simple enough to edit here. */
export function songChords(code: string, caret: number): { chords: string[]; bars: Bars } | null {
  const part = findChords(code, caret);
  return part && !part.scale ? readLoop(part.lit.text) : null;
}

export interface ChordPlan extends Plan {
  /** The code it writes, for showing. */
  preview: string;
  /** Layers this replaces, to keep quiet while the new chords are being tried out. */
  replaces: string[];
}

function bassPlan(code: string, c: Choice): { change?: Change; layer?: string; key?: string; note?: string } {
  if (!c.bass) return {};
  const { part, exists } = findBass(code);
  if (part) return { change: { from: part.lit.from, to: part.lit.to, insert: bassLoop(c) }, key: part.layer.key };
  if (exists) return { note: 'Your bass is too custom to rewrite, so check that it still fits.' };
  return { layer: `${freeLabel(code, 'bass')}: ${bassBody(c)}` };
}

export function planNewChords(code: string, c: Choice): ChordPlan {
  const bass = bassPlan(code, c);
  const label = freeLabel(code, 'chords');
  const body = chordBody(c);
  const loop = /"(<[^"]*)"/.exec(body)![1];
  const comment = `${arrayComment(c.key)}.\n// Each chord takes every other item from it.\n// < > plays one chord after another.`;
  const plan = newLayer(code, label, bass.layer ? `${body}\n\n${bass.layer}` : body, loop, `Add as a new layer: ${label}`, bass.note, comment);
  return {
    ...withBass(plan, bass.change),
    preview: [`${label}: ${body}`, bass.layer ?? (bass.change && `bass: note("${bass.change.insert}")…`)].filter(Boolean).join('\n\n'),
    replaces: bass.key ? [bass.key] : [],
  };
}

/** Swaps the chords of the part that is already there. Null when there is none. */
export function planSwapChords(code: string, caret: number, c: Choice): ChordPlan | null {
  const part = findChords(code, caret);
  if (!part) return null;
  const { lit, scale, layer } = part;
  const insert = scale ? indexLoop(c) : writeLoop(c.chords, c.bars);
  if (!insert) return null;
  const changes: Change[] = [{ from: lit.from, to: lit.to, insert }];
  const octave = scale && (/^[A-Ga-g][b#]?(\d)/.exec(scale.text)?.[1] ?? '3');
  if (scale) changes.push({ from: scale.from, to: scale.to, insert: `${tonic(c.key)}${octave}:${c.key.mode}` });
  changes.sort((a, b) => a.from - b.from);
  const bass = bassPlan(code, c);
  const plan: Plan = {
    kind: 'replace',
    changes,
    select: { from: lit.from, to: lit.from + insert.length },
    label: `Swap the chords in ${layer.name}`,
    // Adding a bass is a separate wish from swapping chords, so only an existing one follows.
    note: bass.note,
  };
  const call = scale ? 'n' : 'chord';
  return {
    ...withBass(plan, bass.change),
    preview: [`${layer.name}: ${call}("${insert}")…`, bass.change && `bass: note("${bass.change.insert}")…`].filter(Boolean).join('\n'),
    replaces: [layer.key, ...(bass.change && bass.key ? [bass.key] : [])],
  };
}

function withBass(plan: Plan, change?: Change): Plan {
  if (!change) return plan;
  const grow = change.from < plan.select.from ? change.insert.length - (change.to - change.from) : 0;
  return {
    ...plan,
    changes: [...plan.changes, change].sort((a, b) => a.from - b.from),
    select: { from: plan.select.from + grow, to: plan.select.to + grow },
  };
}

/** Moves the whole song to another key. Null when nothing in it has a written pitch. */
export function planMove(code: string, caret: number, from: Key, to: Key): Plan | null {
  const changes = moveSong(code, from, to, (symbol) => moveChord(symbol, from, to));
  if (!changes.length) return null;
  let at = caret;
  for (const c of changes) if (c.to <= caret) at += c.insert.length - (c.to - c.from);
  return { kind: 'replace', changes, select: { from: at, to: at }, label: 'Move the song' };
}

/** Bars a second, read from the code, for when nothing is playing yet. */
export function tempoOf(code: string): number | null {
  const m = /^[ \t]*setcp([ms])\(\s*(\d*\.?\d+)\s*(?:\/\s*(\d*\.?\d+)\s*)?\)/m.exec(code);
  if (!m) return null;
  const value = Number(m[2]) / Number(m[3] ?? 1) / (m[1] === 'm' ? 60 : 1);
  return value > 0 && Number.isFinite(value) ? value : null;
}

