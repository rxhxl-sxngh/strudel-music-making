import { Note, Scale } from '@tonaljs/tonal';
import { guessKey, parseScale, type NoteSpan } from '../harmony/tones.ts';
import { noteNameToMidi } from '../pianoroll/pitch.ts';

/*
 * The song's key, the pure part: reading it from the code, spelling its notes,
 * and moving a whole song to another key.
 *
 * A key is a home note plus a mode, which together give a seven-item array of
 * notes. Moving a song keeps every index and swaps the array underneath.
 */

export type Mode = 'major' | 'minor' | 'dorian';

export interface Key {
  /** Pitch class of the home note, 0 = C. */
  root: number;
  mode: Mode;
}

export const MODES: Record<Mode, { steps: number[]; feel: string }> = {
  minor: { steps: [0, 2, 3, 5, 7, 8, 10], feel: 'darker, moodier' },
  major: { steps: [0, 2, 4, 5, 7, 9, 11], feel: 'brighter, happier' },
  dorian: { steps: [0, 2, 3, 5, 7, 9, 10], feel: 'minor, but cooler and less sad' },
};

export const mod12 = (n: number) => ((n % 12) + 12) % 12;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SHARP_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

export const sameKey = (a: Key | null, b: Key | null) => a?.root === b?.root && a?.mode === b?.mode;

export function tonic(key: Key): string {
  return (key.mode === 'major' ? FLAT_NAMES : SHARP_NAMES)[key.root];
}

export const keyName = (key: Key) => `${tonic(key)} ${key.mode}`;

const spelled = new Map<string, string[]>();

/** The key's seven notes in order, e.g. ["A","B","C","D","E","F","G"]. */
export function keyNotes(key: Key): string[] {
  const id = keyName(key);
  let notes = spelled.get(id);
  if (!notes) {
    // Cb and E# are correct but only confuse; write the note people know.
    const plain: Record<string, string> = { Cb: 'B', Fb: 'E', 'E#': 'F', 'B#': 'C' };
    notes = Scale.get(id).notes.map((n) => plain[n] ?? n);
    spelled.set(id, notes);
  }
  return notes;
}

/** Name of any pitch class, spelled the way this key spells it. */
export function pitchName(pc: number, key: Key): string {
  const i = MODES[key.mode].steps.indexOf(mod12(pc - key.root));
  if (i >= 0) return keyNotes(key)[i];
  const notes = keyNotes(key);
  return (notes.some((n) => n.length > 1 && n[1] === 'b') ? FLAT_NAMES : SHARP_NAMES)[mod12(pc)];
}

/** Which of the three modes a scale belongs to. Five-note scales go by their third. */
export function modeOfSteps(steps: number[]): Mode {
  if (steps.includes(4)) return 'major';
  return steps.length === 7 && steps.includes(9) && steps.includes(10) ? 'dorian' : 'minor';
}

// ---- finding pitches in code

/** Blank out comments, keeping offsets, so commented-out calls aren't found. */
export function withoutComments(code: string): string {
  return code.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) =>
    str ? m : m.replace(/[^\n]/g, ' '),
  );
}

export interface Literal {
  /** Offsets of the string's contents. */
  from: number;
  to: number;
  text: string;
}

/** The strings handed directly to a function, e.g. every "..." in note("..."). */
export function literalsOf(code: string, fn: string, from = 0, to = code.length): Literal[] {
  const out: Literal[] = [];
  const re = new RegExp(`(?<![\\w$])${fn}\\(\\s*(["'\`])((?:(?!\\1)[^\\\\])*)\\1`, 'g');
  const clean = withoutComments(code);
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    if (m.index < from || m.index >= to) continue;
    // `${a} e3`: the letters in there can be variables, not notes.
    if (m[2].includes('${')) continue;
    const start = m.index + m[0].indexOf(m[1]) + 1;
    out.push({ from: start, to: start + m[2].length, text: m[2] });
  }
  return out;
}

const SCALE_TOKEN = /(?<![\w#])([A-Ga-g][b#]?)(-?\d)?:([a-z][a-z:]*)/g;
const NOTE_TOKEN = /(?<![\w#.:])([A-Ga-g](?:##|bb|[#b])?)(-?\d)?(?![\w#:])/g;
export const CHORD_TOKEN = /(?<![\w#^.:/])([A-G][b#]?)([^\s<>\[\]{}(),|!@*%?~]*)/g;

export interface FoundKey {
  key: Key;
  /** True when no .scale() says so and it was worked out from the notes. */
  guessed: boolean;
}

/** The key the code is written in: from its .scale() calls, or else from its notes and chords. */
export function keyOfCode(code: string): FoundKey | null {
  const votes = new Map<string, { key: Key; n: number }>();
  for (const lit of literalsOf(code, 'scale')) {
    for (const m of lit.text.matchAll(SCALE_TOKEN)) {
      const scale = parseScale(m[0]);
      if (!scale) continue;
      const key = { root: scale.root, mode: modeOfSteps(scale.steps) };
      const vote = votes.get(keyName(key));
      if (vote) vote.n++;
      else votes.set(keyName(key), { key, n: 1 });
    }
  }
  const winner = [...votes.values()].sort((a, b) => b.n - a.n)[0];
  if (winner) return { key: winner.key, guessed: false };

  const spans: NoteSpan[] = [];
  for (const lit of literalsOf(code, 'note')) {
    [...lit.text.matchAll(NOTE_TOKEN)].forEach((m, i) => spans.push({ midi: noteNameToMidi(m[0])!, begin: i, end: i + 1 }));
  }
  for (const lit of literalsOf(code, 'chord')) {
    [...lit.text.matchAll(CHORD_TOKEN)].forEach((m, i) => {
      const root = 48 + Note.get(m[1]).chroma!;
      const minor = /^(m(?!aj)|-|o|h)/.test(m[2]);
      const fifth = /^(o|h|m7b5|-7b5)/.test(m[2]) ? 6 : 7;
      for (const step of [0, minor ? 3 : 4, fifth]) spans.push({ midi: root + step, begin: i, end: i + 1 });
    });
  }
  const guess = guessKey(spans);
  return guess && { key: { root: guess.root, mode: modeOfSteps(guess.steps) }, guessed: true };
}

// ---- moving to another key

/** Semitones from one home note to the other, the short way round. */
function shift(from: Key, to: Key): number {
  const up = mod12(to.root - from.root);
  // Half an octave is equally far both ways; choose so that going back undoes it.
  if (up === 6) return from.root < 6 ? 6 : -6;
  return up > 6 ? up - 12 : up;
}

/** The same place in the new key: same index if the note is in the key, else the same distance from home. */
export function moveMidi(midi: number, from: Key, to: Key): number {
  const rel = mod12(midi - from.root);
  const i = MODES[from.mode].steps.indexOf(rel);
  return midi + shift(from, to) + (i >= 0 ? MODES[to.mode].steps[i] - rel : 0);
}

function moveNote(name: string, octave: string | undefined, from: Key, to: Key): string {
  const midi = moveMidi(noteNameToMidi(name + (octave ?? ''))!, from, to);
  let moved = pitchName(mod12(midi), to);
  if (name[0] === name[0].toLowerCase()) moved = moved[0].toLowerCase() + moved.slice(1);
  const oct = Math.floor(midi / 12) - 1;
  return octave === undefined && oct === 3 ? moved : moved + oct;
}

function moveScale(name: string, octave: string | undefined, mode: string, from: Key, to: Key): string {
  const steps = parseScale(`${name}:${mode}`)?.steps;
  const midi = noteNameToMidi(name + (octave ?? ''))! + shift(from, to);
  let newMode = mode;
  if (steps && from.mode !== to.mode) {
    const third = to.mode === 'major' ? 4 : 3;
    if (steps.length >= 7) newMode = to.mode;
    else if (!steps.includes(third)) newMode = to.mode === 'major' ? 'major:pentatonic' : 'minor:pentatonic';
  }
  const oct = octave === undefined ? '' : String(Math.floor(midi / 12) - 1);
  return `${pitchName(mod12(midi), to)}${oct}:${newMode}`;
}

export interface Edit {
  from: number;
  to: number;
  insert: string;
}

/** Edits that move every written pitch in the song. `moveChord` handles one chord symbol. */
export function moveSong(code: string, from: Key, to: Key, moveChord: (symbol: string) => string): Edit[] {
  const edits: Edit[] = [];
  const swap = (fn: string, token: RegExp, move: (m: RegExpMatchArray) => string) => {
    for (const lit of literalsOf(code, fn)) {
      const insert = lit.text.replace(token, (...args) => move(args as unknown as RegExpMatchArray));
      if (insert !== lit.text) edits.push({ from: lit.from, to: lit.to, insert });
    }
  };
  swap('scale', SCALE_TOKEN, (m) => moveScale(m[1], m[2], m[3], from, to));
  swap('note', NOTE_TOKEN, (m) => moveNote(m[1], m[2], from, to));
  swap('chord', CHORD_TOKEN, (m) => moveChord(m[0]));
  // Comments that name the key would now be lying.
  for (const m of code.matchAll(/^([ \t]*\/\/ .*· )([A-G][b#]?) (major|minor|dorian)[ \t]*$/gm)) {
    const at = m.index + m[1].length;
    edits.push({ from: at, to: m.index + m[0].trimEnd().length, insert: keyName(to) });
  }
  for (const m of code.matchAll(/^\/\/ [A-G][b#]? \w+ is the array \[[^\]\n]*\]/gm)) {
    edits.push({ from: m.index, to: m.index + m[0].length, insert: arrayComment(to) });
  }
  return edits.sort((a, b) => a.from - b.from);
}

/** A call whose pitches moveSong leaves alone because they are computed or numbers, e.g. "note(riff…)"; null if there is none. */
export function unmovedCall(code: string): string | null {
  const clean = withoutComments(code);
  const computed = /(?<![\w$])(?:note|chord|scale|freq)\(\s*(?:`[^`]*\$\{|[\w$([{])[^\s,()]*/.exec(clean);
  if (computed) return `${computed[0]}…)`;
  const numbers = /(?<!(?:add|sub)\()(?<![\w$])note\(\s*["'`][^"'`]*?(?<![\w.#*/!@(,-])\d{2,3}(?![\w.#])[^"'`]*["'`]/.exec(clean);
  return numbers && `${numbers[0]})`;
}

export const arrayComment = (key: Key) => `// ${keyName(key)} is the array [${keyNotes(key).join(', ')}]`;
