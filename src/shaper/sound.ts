import { PARAMS, paramSpec, setParam, readSound, type Param, type Sound } from './chain.ts';
import { tidy } from '../scrub/numbers.ts';

/*
 * What the settings of a layer do to its sound, as numbers to draw. This follows
 * superdough 1.4, Strudel's audio engine, including what it fills in for
 * settings the code leaves out.
 */

/** 'synth' makes its own waves. 'sample' is a recording with its own length. 'held' is a recording that lasts as long as its note. */
export type Source = 'synth' | 'sample' | 'held';

/** `typeOf` gives what Strudel has a sound registered as. */
export function sourceOf(sound: Sound, typeOf: (name: string) => string | undefined): Source {
  const kinds = sound.sounds.map((name): Source => {
    // These two make their own drum, with an envelope of their own inside.
    if (name === 'sbd' || name === 'goabd') return 'sample';
    const type = typeOf(name);
    return type === 'synth' ? 'synth' : name.startsWith('gm_') || type === 'soundfont' || type === 'wavetable' ? 'held' : 'sample';
  });
  return kinds.find((k) => k !== 'synth') ?? 'synth';
}

export interface Envelope {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

const env = (attack: number, decay: number, sustain: number, release: number): Envelope => ({ attack, decay, sustain, release });
const SYNTH = env(0.001, 0.05, 0.6, 0.01);
const PLAIN = env(0.001, 0.001, 1, 0.01);
const FILTER = env(0.005, 0.14, 0, 0.1);

/** The envelope Strudel uses when only some of its four numbers are given. */
export function fillEnvelope(a: number | undefined, d: number | undefined, s: number | undefined, r: number | undefined, none: Envelope): Envelope {
  if (a === undefined && d === undefined && s === undefined && r === undefined) return none;
  const sustain = s ?? (d === undefined ? 1 : 0.001);
  return env(Math.max(a ?? 0, 0.001), Math.max(d ?? 0, 0.001), Math.min(sustain, 1), Math.max(r ?? 0, 0.01));
}

const valueOf = (sound: Sound, param: Param) => sound.settings[param]?.value ?? undefined;

export const volumeOf = (sound: Sound, source: Source): Envelope =>
  fillEnvelope(valueOf(sound, 'attack'), valueOf(sound, 'decay'), valueOf(sound, 'sustain'), valueOf(sound, 'release'), source === 'synth' ? SYNTH : PLAIN);

/** Level at time t, for a note held until `held`. Runs from `from` to `to`; `curved` moves by ratio, like a filter. */
export function levelAt(e: Envelope, held: number, t: number, from = 0, to = 1, curved = false): number {
  const stay = from + e.sustain * (to - from);
  const move = (a: number, b: number, x: number) => (curved ? a * (b / a) ** x : a + (b - a) * x);
  // What a cut-off note reaches is worked out in a straight line, also for filters.
  const reach = (x: number) => (x < e.attack ? from + ((to - from) * x) / e.attack : to + ((stay - to) * Math.min(1, (x - e.attack) / e.decay)));
  if (t >= held) return t >= held + e.release ? from : move(held < e.attack + e.decay ? reach(held) : stay, from, (t - held) / e.release);
  if (t < e.attack) return held < e.attack ? move(from, reach(held), t / held) : move(from, to, t / e.attack);
  const end = Math.min(held, e.attack + e.decay);
  return t < end ? move(to, reach(end), (t - e.attack) / (end - e.attack)) : stay;
}

export interface Filter {
  /** Undefined when the code has no such filter. */
  lpf?: number;
  lpq: number;
  hpf?: number;
  hpq: number;
  /** How far the low-pass opens on each hit, in octaves. 0 when it stands still. */
  octaves: number;
  envelope: Envelope;
  /** How many times the filter is applied: the 24db kinds are twice as steep. */
  passes: number;
}

export function filterOf(sound: Sound): Filter {
  const at = (p: Param) => valueOf(sound, p);
  const parts = [at('lpattack'), at('lpdecay'), at('lpsustain'), at('lprelease')] as const;
  const moves = at('lpenv') !== undefined || parts.some((v) => v !== undefined);
  return {
    lpf: at('lpf'),
    lpq: at('lpq') ?? 1,
    hpf: at('hpf'),
    hpq: at('hpq') ?? 1,
    octaves: moves ? (at('lpenv') ?? 1) : 0,
    envelope: fillEnvelope(...parts, FILTER),
    passes: sound.ftype === '12db' ? 1 : 2,
  };
}

/** Where the low-pass filter stands at time t of a note. */
export function cutoffAt(f: Filter, held: number, t: number): number {
  const base = f.lpf ?? 20000;
  if (!f.octaves) return base;
  const open = Math.min(20000, base * 2 ** Math.abs(f.octaves));
  return f.octaves > 0 ? levelAt(f.envelope, held, t, base, open, true) : levelAt(f.envelope, held, t, open, base, true);
}

/** How much of a frequency a filter lets through, in decibels. The browser's own filter formula. */
export function passes(kind: 'lowpass' | 'highpass', cutoff: number, q: number, freq: number, rate = 48000): number {
  const w0 = (2 * Math.PI * Math.min(cutoff, rate / 2 - 1)) / rate;
  const w = (2 * Math.PI * freq) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * 10 ** (q / 20));
  const b1 = kind === 'lowpass' ? 1 - cos : -(1 + cos);
  const b0 = Math.abs(b1) / 2;
  const power = (c0: number, c1: number, c2: number) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(Math.max(1e-12, power(b0, b1, b0) / power(1 + alpha, -2 * cos, 1 - alpha)));
}

/** The filters together. `cutoff` stands in for the low-pass frequency while it moves. */
export function responseAt(f: Filter, freq: number, cutoff = f.lpf): number {
  const low = cutoff === undefined ? 0 : passes('lowpass', cutoff, f.lpq, freq);
  const high = f.hpf === undefined ? 0 : passes('highpass', f.hpf, f.hpq, freq);
  return (low + high) * f.passes;
}

export interface Echo {
  level: number;
  /** Seconds between echoes. */
  time: number;
  /** The same as a share of a loop, unless the code gives seconds. */
  sync?: number;
  feedback: number;
}

export function echoOf(sound: Sound, cps: number): Echo {
  const time = valueOf(sound, 'delaytime');
  const sync = valueOf(sound, 'delaysync') ?? 3 / 16;
  return {
    level: valueOf(sound, 'delay') ?? 0,
    time: time ?? sync / cps,
    sync: time === undefined ? sync : undefined,
    feedback: Math.min(0.98, valueOf(sound, 'delayfeedback') ?? 0.5),
  };
}

export const roomOf = (sound: Sound) => ({ level: valueOf(sound, 'room') ?? 0, seconds: valueOf(sound, 'roomsize') ?? 2 });

/** One sample of a wave after crush, shape and distort, in the order Strudel runs them. */
export function roughen(sound: Sound, x: number): number {
  const crush = valueOf(sound, 'crush');
  const shape = valueOf(sound, 'shape');
  const distort = valueOf(sound, 'distort');
  const bend = (v: number, k: number) => ((1 + k) * v) / (1 + k * Math.abs(v));
  let y = x;
  if (crush !== undefined) {
    const steps = 2 ** (Math.max(1, crush) - 1);
    y = Math.round(y * steps) / steps;
  }
  if (shape !== undefined) y = bend(y, (2 * Math.min(shape, 0.999)) / (1 - Math.min(shape, 0.999)));
  if (distort !== undefined) y = bend(y, Math.expm1(distort)) * (valueOf(sound, 'distortvol') ?? 1);
  return y;
}

// ---- the stages of the pipeline

export type StageId = 'volume' | 'filter' | 'grit' | 'pan' | 'echo' | 'reverb';

export const STAGE_PARAMS: Record<StageId, Param[]> = {
  volume: ['attack', 'decay', 'sustain', 'release', 'gain'],
  filter: ['lpf', 'lpq', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease', 'hpf', 'hpq'],
  grit: ['crush', 'shape', 'distort', 'distortvol'],
  pan: ['pan'],
  echo: ['delay', 'delaysync', 'delaytime', 'delayfeedback'],
  reverb: ['room', 'roomsize'],
};

export const isSet = (sound: Sound, stage: StageId) => STAGE_PARAMS[stage].some((p) => p !== 'gain' && sound.settings[p]);

/** What a control amounts to now, whether the code says so or Strudel fills it in. */
export function currentValue(sound: Sound, source: Source, cps: number, param: Param): number {
  const set = valueOf(sound, param);
  if (set !== undefined) return set;
  const f = filterOf(sound);
  const values: Partial<Record<Param, number>> = {
    ...volumeOf(sound, source),
    gain: 0.8,
    lpf: 20000,
    lpq: 1,
    lpenv: f.octaves,
    lpattack: f.envelope.attack,
    lpdecay: f.envelope.decay,
    lpsustain: f.envelope.sustain,
    lprelease: f.envelope.release,
    hpf: 20,
    hpq: 1,
    crush: 16,
    distortvol: 1,
    pan: 0.5,
    delaysync: 3 / 16,
    delaytime: echoOf(sound, cps).time,
    delayfeedback: 0.5,
    roomsize: 2,
    orbit: 1,
  };
  return values[param] ?? 0;
}

const FAMILIES: Param[][] = [
  ['attack', 'decay', 'sustain', 'release'],
  ['lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease'],
];

/**
 * Changes some controls. Strudel fills in the rest of an envelope differently
 * depending on which numbers are given, so setting one could silently move
 * another; those are written out to stay where they are.
 */
export function change(code: string, start: number, source: Source, values: Partial<Record<Param, number>>): string {
  const before = readSound(code, start);
  if (!before) return code;
  let out = code;
  // What is so already doesn't need saying.
  const wanted = PARAMS.filter((p) => values[p] !== undefined && (before.settings[p] || Math.abs(currentValue(before, source, 1, p) - values[p]) > 0.011 || p === 'delaysync'));
  for (const p of wanted) out = setParam(out, start, p, values[p]!);
  for (const family of FAMILIES) {
    if (!wanted.some((p) => family.includes(p))) continue;
    for (const p of family) {
      // Nothing moved before, so there is nothing to keep.
      if (p === 'lpenv' || wanted.includes(p) || (family[0] === 'lpenv' && !filterOf(before).octaves)) continue;
      const now = readSound(out, start);
      if (!now) return out;
      const was = currentValue(before, source, 1, p);
      if (Math.abs(currentValue(now, source, 1, p) - was) > 0.011) out = setParam(out, start, p, tidy(was, paramSpec(p)));
    }
  }
  return out;
}

// ---- words for it

export interface Feel {
  word: string;
  stage: StageId;
  /** Does the layer sound like this now? */
  is(sound: Sound, source: Source): boolean;
  /** What makes it so. */
  why: string;
  apply: Partial<Record<Param, number>>;
}

export const FEELS: Feel[] = [
  {
    word: 'plucky',
    stage: 'volume',
    is: (s, source) => {
      const e = volumeOf(s, source);
      return e.attack <= 0.03 && e.sustain <= 0.25 && e.decay <= 0.4;
    },
    why: 'It is loudest at the first instant and fades at once, like a plucked string.',
    apply: { attack: 0, decay: 0.15, sustain: 0 },
  },
  {
    word: 'soft',
    stage: 'volume',
    is: (s, source) => volumeOf(s, source).attack >= 0.05,
    why: 'It fades in, so there is no click at the start for your ear to catch on.',
    apply: { attack: 0.15, decay: 0.1, sustain: 0.8, release: 0.4 },
  },
  {
    word: 'dark',
    stage: 'filter',
    is: (s) => {
      const f = filterOf(s);
      return f.lpf !== undefined && f.lpf * 2 ** Math.max(0, f.octaves) <= 1200;
    },
    why: 'The filter takes the high frequencies out, like music heard through a wall.',
    apply: { lpf: 500 },
  },
  {
    word: 'squelchy',
    stage: 'filter',
    is: (s) => {
      const f = filterOf(s);
      return f.lpf !== undefined && f.octaves >= 1.5 && f.envelope.decay <= 0.5;
    },
    why: 'The filter snaps open on every hit and closes again, so each note goes from bright to dark.',
    apply: { lpf: 400, lpq: 8, lpenv: 3, lpdecay: 0.2 },
  },
  {
    word: 'thin',
    stage: 'filter',
    is: (s) => (filterOf(s).hpf ?? 0) >= 300,
    why: 'The low frequencies are filtered out, like a small phone speaker.',
    apply: { hpf: 500 },
  },
  {
    word: 'gritty',
    stage: 'grit',
    is: (s) => (valueOf(s, 'distort') ?? 0) >= 0.5 || (valueOf(s, 'shape') ?? 0) >= 0.3 || (valueOf(s, 'crush') ?? 16) <= 6,
    why: 'The wave is pushed out of shape, which adds buzz that was not there before.',
    apply: { distort: 1.5, distortvol: 0.5 },
  },
  {
    word: 'echoing',
    stage: 'echo',
    is: (s) => (valueOf(s, 'delay') ?? 0) >= 0.2,
    why: 'Copies of each note come back later, each one quieter.',
    apply: { delay: 0.5 },
  },
  {
    word: 'far away',
    stage: 'reverb',
    is: (s) => (valueOf(s, 'room') ?? 0) >= 0.5,
    why: 'You hear a lot of the room compared to the sound itself, as you do from the far end of a hall.',
    apply: { room: 0.8, roomsize: 4 },
  },
];

/**
 * Layers on one orbit share one echo and one reverb machine, so they can't have
 * different ones. Returns the other layers that this one disagrees with.
 */
export function sharedWith(sound: Sound, others: Sound[], cps: number): Sound[] {
  const orbit = valueOf(sound, 'orbit') ?? 1;
  const echo = echoOf(sound, cps);
  const room = roomOf(sound);
  const differ = (a: number, b: number) => Math.abs(a - b) > 0.001;
  return others.filter((o) => {
    if ((valueOf(o, 'orbit') ?? 1) !== orbit) return false;
    const e = echoOf(o, cps);
    const r = roomOf(o);
    return (
      (echo.level > 0 && e.level > 0 && (differ(e.time, echo.time) || differ(e.feedback, echo.feedback))) ||
      (room.level > 0 && r.level > 0 && differ(r.seconds, room.seconds))
    );
  });
}

export function freeOrbit(all: Sound[]): number {
  const used = new Set(all.map((s) => valueOf(s, 'orbit') ?? 1));
  let n = 2;
  while (used.has(n)) n++;
  return n;
}
