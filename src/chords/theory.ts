import type { Tone } from '../harmony/tones.ts';
import { CHORD_TOKEN, MODES, keyNotes, mod12, moveMidi, pitchName, type Key, type Mode } from '../key/songKey.ts';

/*
 * Chords as code: a scale is an array, a chord takes every other item starting
 * from some index, and a progression is a loop over such starting points.
 */

/** Semitones above the root for every chord name this panel writes, plus common ones people type. */
export const SHAPES: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  o: [0, 3, 6],
  '^7': [0, 4, 7, 11],
  '7': [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  '^9': [0, 4, 7, 11, 14],
  '9': [0, 4, 7, 10, 14],
  '7b9': [0, 4, 7, 10, 13],
  m9: [0, 3, 7, 10, 14],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  sus: [0, 5, 7],
  o7: [0, 3, 6, 9],
};
/** The kinds that come up when stacking every other note of a scale. */
const STACKED = ['', 'm', 'o', '^7', '7', 'm7', 'm7b5', '^9', '9', 'm9'];
const nameOfShape = new Map(STACKED.map((name) => [SHAPES[name].join(), name]));

/** How many notes to stack: 3 is plain, 4 adds the 7th, 5 adds the 9th. */
export type Size = 3 | 4 | 5;

export interface Chord {
  symbol: string;
  /** Pitch classes, root first. */
  notes: number[];
  /** Position of each note in the scale array, counting on past the end; null for notes outside the key. */
  indexes: (number | null)[];
}

/** Reads a chord name such as "F#m7". Null when the kind of chord isn't one we know. */
export function parseChord(symbol: string): { root: number; suffix: string; shape: number[] | null } | null {
  const m = /^([A-G])([b#]?)(.*)$/.exec(symbol);
  if (!m) return null;
  const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const suffix = m[3].replace(/^-/, 'm').replace(/^(maj|M)(?=\d|$)/, '^').replace(/^\^$/, '').replace(/^h7?$/, 'm7b5');
  return { root: mod12(letters[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)), suffix: m[3], shape: SHAPES[suffix] ?? null };
}

/**
 * A chord name for people. Strudel writes diminished chords as "Do", which
 * reads as the word; code keeps that spelling, everything else says "D dim".
 */
export function chordLabel(symbol: string): string {
  return symbol.replace(/^([A-G][b#]?)o(7?)$/, '$1 dim$2');
}

function indexIn(semitones: number, key: Key): number | null {
  const i = MODES[key.mode].steps.indexOf(mod12(semitones));
  return i < 0 ? null : i + 7 * Math.floor(semitones / 12);
}

/** A chord name with its notes and indexes in this key, or null for kinds we can't take apart. */
export function describeChord(symbol: string, key: Key): Chord | null {
  const parsed = parseChord(symbol);
  if (!parsed?.shape) return null;
  const from = mod12(parsed.root - key.root);
  return {
    symbol,
    notes: parsed.shape.map((s) => mod12(parsed.root + s)),
    indexes: parsed.shape.map((s) => indexIn(from + s, key)),
  };
}

/** The chord that starts at `scale[degree]` and takes every other note. */
export function chordAt(degree: number, size: Size, key: Key): Chord {
  const { steps } = MODES[key.mode];
  const at = (i: number) => steps[i % 7] + 12 * Math.floor(i / 7);
  // A few stacks have no usual name (and a sour top note), so those stop one note earlier.
  for (let n: number = size; ; n--) {
    const shape = Array.from({ length: n }, (_, k) => at(degree + 2 * k) - at(degree));
    const suffix = nameOfShape.get(shape.join());
    if (suffix !== undefined) return describeChord(keyNotes(key)[degree] + suffix, key)!;
  }
}

/** One popular chord from outside each key: its root's index and what changed. */
export const SPICE: Record<Mode, { degree: number; suffix: Record<Size, string>; why: string }> = {
  minor: { degree: 4, suffix: { 3: '', 4: '7', 5: '7b9' }, why: 'One note is raised to sit a semitone under home, so it pulls back much harder.' },
  dorian: { degree: 4, suffix: { 3: '', 4: '7', 5: '9' }, why: 'One note is raised to sit a semitone under home, so it pulls back much harder.' },
  major: { degree: 3, suffix: { 3: 'm', 4: 'm7', 5: 'm9' }, why: 'Borrowed from the minor key: a sudden shadow, then back to the light.' },
};
export const SPICE_ID = 7;

/** The eight chords on offer: one per scale index, then the spicy one. */
export function palette(key: Key, size: Size): Chord[] {
  const spice = SPICE[key.mode];
  return [
    ...MODES[key.mode].steps.map((_, i) => chordAt(i, size, key)),
    describeChord(keyNotes(key)[spice.degree] + spice.suffix[size], key)!,
  ];
}

export type Feel = 'home' | 'close' | 'away' | 'pull';

export const FEELS: Record<Feel, { label: string; tone: Tone; about: string }> = {
  home: { label: 'Home', tone: 'home', about: 'The chord the song rests on.' },
  close: { label: 'Near home', tone: 'settled', about: 'Shares two notes with the home chord, so it can stand in for it.' },
  away: { label: 'Away', tone: 'passing', about: 'Leaves home without demanding to go back.' },
  pull: { label: 'Pulls home', tone: 'tense', about: 'Holds the note one semitone under home, which wants to resolve.' },
};

/** What a chord does in the key, from its first three notes. */
export function feelOf(chord: Chord, key: Key): Feel {
  const triad = chord.notes.slice(0, 3);
  const { steps } = MODES[key.mode];
  const home = [0, 2, 4].map((i) => mod12(key.root + steps[i]));
  const shared = triad.filter((n) => home.includes(n)).length;
  if (shared === 3) return 'home';
  if (shared === 2) return 'close';
  return triad.includes(mod12(key.root - 1)) ? 'pull' : 'away';
}

export const sharedNotes = (a: Chord, b: Chord): number[] => a.notes.filter((n) => b.notes.includes(n));

/** The same chord job in another key: in-key chords keep their index, others keep their distance. */
export function moveChord(symbol: string, from: Key, to: Key): string {
  const parsed = parseChord(symbol);
  if (!parsed) return symbol;
  const chord = describeChord(symbol, from);
  if (from.mode !== to.mode && chord?.indexes.every((i) => i !== null)) {
    return chordAt(chord.indexes[0]! % 7, Math.min(5, chord.notes.length) as Size, to).symbol;
  }
  return pitchName(moveMidi(60 + parsed.root, from, to), to) + parsed.suffix;
}

/** The same chord with more or fewer notes. Chords we don't offer are left as they are. */
export function resizeChord(symbol: string, size: Size, key: Key): string {
  for (const s of [3, 4, 5] as Size[]) {
    const i = palette(key, s).findIndex((c) => c.symbol === symbol);
    if (i >= 0) return palette(key, size)[i].symbol;
  }
  return symbol;
}

export interface Progression {
  name: string;
  about: string;
  /** Scale indexes to start chords from; 7 is the spicy chord. */
  degrees: number[];
}

export const PROGRESSIONS: Record<Mode, Progression[]> = {
  minor: [
    { name: 'Anthem', degrees: [0, 5, 2, 6], about: 'Big and emotional. Starts dark, opens up on the third chord.' },
    { name: 'Night drive', degrees: [0, 6, 5, 6], about: 'Rocks down two steps and back. Keeps moving without arriving.' },
    { name: 'Lift-off', degrees: [5, 6, 0, 0], about: 'Climbs two steps into home, then stays there. A dance floor favourite.' },
    { name: 'Staircase', degrees: [0, 6, 5, SPICE_ID], about: 'Walks down from home, and the last chord throws you back to the top.' },
    { name: 'Two moods', degrees: [0, 0, 3, 3], about: 'Two bars home, two bars away. Leaves room for a melody.' },
  ],
  major: [
    { name: 'Four-chord pop', degrees: [0, 4, 5, 3], about: 'The best-known loop in pop. Bright, with one sad turn.' },
    { name: 'Pop, sad side first', degrees: [5, 3, 0, 4], about: 'The same four chords, started from the minor one.' },
    { name: 'Doo-wop', degrees: [0, 5, 3, 4], about: 'Sweet and old-fashioned. The last chord leads round to the first.' },
    { name: 'Three-chord rock', degrees: [0, 3, 4, 3], about: 'Only major chords. Simple and confident.' },
    { name: 'Jazz turn', degrees: [1, 4, 0, 5], about: 'Heads for home by the strongest road. Try it with 4 or 5 notes.' },
    { name: 'Bittersweet', degrees: [0, 3, SPICE_ID, 0], about: 'One note of the second chord drops, and the sun goes in.' },
  ],
  dorian: [
    { name: 'Funk vamp', degrees: [0, 3, 0, 3], about: 'Two chords back and forth. The bright second one is the dorian sound.' },
    { name: 'Cool jazz', degrees: [0, 0, 1, 0], about: 'Slides up one step and back, very relaxed.' },
    { name: 'Desert road', degrees: [0, 6, 3, 0], about: 'Down a step, then a bright turn on the way home.' },
  ],
};

// ---- progressions as text

export type Bars = 0.5 | 1 | 2;
const SPEED: Record<string, Bars> = { '': 1, '/2': 2, '*2': 0.5 };

export function writeLoop(items: string[], bars: Bars): string {
  const speed = Object.keys(SPEED).find((k) => SPEED[k] === bars)!;
  return `<${items.join(' ')}>${speed}`;
}

/** Reads a chord string like "<Am F C!2>/2". Null for anything fancier, which we shouldn't rewrite. */
export function readLoop(text: string): { chords: string[]; bars: Bars } | null {
  const m = /^\s*(?:<([^<>]+)>(\/2|\*2)?|(\S+))\s*$/.exec(text);
  if (!m) return null;
  const chords: string[] = [];
  for (const token of (m[1] ?? m[3]).trim().split(/\s+/)) {
    const [, symbol, times] = /^([^!]+)(?:!(\d+))?$/.exec(token) ?? [];
    if (!symbol || symbol.replace(CHORD_TOKEN, '') !== '') return null;
    for (let i = 0; i < Number(times ?? 1); i++) chords.push(symbol);
  }
  return chords.length <= 16 ? { chords, bars: SPEED[m[2] ?? ''] } : null;
}

/** "[0,2,4]" for a chord, with # on notes raised out of the key and b on lowered ones. */
export function writeIndexes(symbol: string, key: Key): string | null {
  const chord = describeChord(symbol, key);
  const parsed = parseChord(symbol);
  if (!chord || !parsed?.shape) return null;
  const from = mod12(parsed.root - key.root);
  const parts = parsed.shape.map((s, k) => {
    const own = chord.indexes[k];
    if (own !== null) return String(own);
    // Stacked thirds land on every other index, so an altered note still belongs to one.
    const guess = (chord.indexes[0] ?? NaN) + 2 * k;
    const diff = from + s - (MODES[key.mode].steps[guess % 7] + 12 * Math.floor(guess / 7));
    return diff === 1 ? `${guess}#` : diff === -1 ? `${guess}b` : null;
  });
  return parts.includes(null) ? null : `[${parts.join(',')}]`;
}
