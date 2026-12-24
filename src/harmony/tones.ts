import { Interval, Note, Scale } from '@tonaljs/tonal';

/*
 * Harmony colours, the pure part: which notes feel like home and which ones pull.
 *
 * The rule is small enough to say out loud. The "home chord" is steps 1, 3 and 5
 * of the scale. A note one semitone away from any of them, or outside the scale
 * altogether, sounds tense because it wants to slide onto its neighbour. That is
 * also why pentatonic scales feel safe: they simply leave those notes out.
 */

export type Tone = 'home' | 'settled' | 'passing' | 'tense';

export interface SongKey {
  /** Pitch class of the home note, 0 = C. */
  root: number;
  /** Semitones above the root that are in the scale, ascending, starting with 0. */
  steps: number[];
  /** Readable name, e.g. "D minor pentatonic". */
  name: string;
  /** True when worked out from the notes because no .scale() names it. */
  guessed: boolean;
}

export interface NoteSpan {
  midi: number;
  begin: number;
  end: number;
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Reads a Strudel scale name such as "D4:minor:pentatonic". Null when it isn't a scale. */
export function parseScale(value: unknown): SongKey | null {
  if (Array.isArray(value)) value = value.flat().join(' ');
  if (typeof value !== 'string') return null;
  const scale = Scale.get(value.replaceAll(':', ' '));
  if (scale.empty || !scale.tonic) return null;
  const root = Note.get(scale.tonic).chroma;
  if (root === undefined || Number.isNaN(root)) return null;
  const steps = [...new Set(scale.intervals.map((i) => mod12(Interval.semitones(i) ?? 0)))].sort((a, b) => a - b);
  return { root, steps, name: `${Note.get(scale.tonic).pc} ${scale.type}`, guessed: false };
}

/** Steps 1, 3 and 5 of a scale, as semitones above its root. */
export function homeChord(steps: number[]): number[] {
  const third = steps.includes(4) ? 4 : steps.includes(3) ? 3 : null;
  return [0, ...(third === null ? [] : [third]), ...(steps.includes(7) ? [7] : [])];
}

export function toneOf(midi: number, key: SongKey): Tone {
  const step = mod12(Math.round(midi) - key.root);
  if (step === 0) return 'home';
  const chord = homeChord(key.steps);
  if (chord.includes(step)) return 'settled';
  if (!key.steps.includes(step)) return 'tense';
  return chord.some((c) => mod12(step - c) === 1 || mod12(c - step) === 1) ? 'tense' : 'passing';
}

/** 1-based position in the scale, or null for notes outside it. */
export function stepOf(midi: number, key: SongKey): number | null {
  const i = key.steps.indexOf(mod12(Math.round(midi) - key.root));
  return i === -1 ? null : i + 1;
}

/**
 * The key used for notes that carry no scale of their own, like chord symbols.
 * A five-note scale would call most chord notes "outside", so fill it up to the
 * seven-note major or minor scale it was cut from.
 */
export function fullKey(key: SongKey): SongKey {
  if (key.steps.length >= 7) return key;
  const base = key.steps.includes(3) && !key.steps.includes(4) ? MINOR : MAJOR;
  return { ...key, steps: [...new Set([...base, ...key.steps])].sort((a, b) => a - b) };
}

// How strongly each step belongs to a major or minor key (Krumhansl & Kessler's listener ratings).
const MAJOR_FIT = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_FIT = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / 12;
  const mb = b.reduce((x, y) => x + y, 0) / 12;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < 12; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Best-fitting major or minor key for some notes. Low and long notes count for more. */
export function guessKey(notes: NoteSpan[]): SongKey | null {
  if (!notes.length) return null;
  const weight = new Array<number>(12).fill(0);
  let first = notes[0];
  for (const n of notes) {
    weight[mod12(Math.round(n.midi))] += Math.min(1, n.end - n.begin) * (n.midi < 48 ? 2 : 1);
    if (n.begin < first.begin || (n.begin === first.begin && n.midi < first.midi)) first = n;
  }
  // Loops tend to start on their home note.
  weight[mod12(Math.round(first.midi))] *= 1.6;
  let best: SongKey | null = null;
  let bestFit = -Infinity;
  for (let root = 0; root < 12; root++) {
    const rotated = weight.map((_, i) => weight[(i + root) % 12]);
    for (const minor of [true, false]) {
      const fit = correlation(rotated, minor ? MINOR_FIT : MAJOR_FIT);
      if (fit <= bestFit) continue;
      bestFit = fit;
      best = { root, steps: minor ? MINOR : MAJOR, name: `${NAMES[root]} ${minor ? 'minor' : 'major'}`, guessed: true };
    }
  }
  return best;
}
