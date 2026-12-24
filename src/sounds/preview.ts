import { getAudioContext, soundMap, superdough } from '@strudel/webaudio';
import { fileOf } from '../audio/preload';
import { failureOf } from '../offline/soundFetch';
import type { Machine, Sound } from './catalog';

/** Cut group for previews, so a new one stops a long sample still ringing from the last. */
const CUT = 'sound-browser';

/** The newest preview wins: slow downloads of older ones stay silent. */
let latest = 0;

/** Plays one event. Rejects if its file can't be fetched right now, rather than wait until it can. */
function playEvent(value: Record<string, unknown>, at: number, seconds: number): Promise<unknown> {
  const file = fileOf(value);
  const playing = superdough({ ...value }, at, seconds);
  return file ? Promise.race([playing, failureOf(file)]) : playing;
}

/**
 * Plays, and tries once more shortly after if that fails: when a preview is the
 * very first click on the page, Strudel's audio worklets are still starting up.
 */
async function attempt(id: number, play: () => Promise<void>): Promise<void> {
  const ac = getAudioContext();
  if (ac.state !== 'running') await Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 1000))]);
  try {
    await play();
  } catch {
    await new Promise((r) => setTimeout(r, 500));
    if (id === latest) await play();
  }
}

/**
 * Strudel drops a sound whose file arrives after its start time. So load by
 * asking for it once, and ask again if it came too late.
 */
async function trigger(value: Record<string, unknown>, delay: number, seconds: number): Promise<boolean> {
  const ac = getAudioContext();
  const at = ac.currentTime + delay;
  await playEvent(value, at, seconds);
  return ac.currentTime < at;
}

function valueOf(sound: Sound, variation: number): Record<string, unknown> {
  // The gabba kicks are recorded far louder than everything else.
  const base = { s: sound.name, n: variation, gain: sound.name.startsWith('gabba') ? 0.3 : 0.7 };
  if (sound.role === 'noise') return { ...base, gain: 0.4, decay: 0.12, sustain: 0 };
  if (sound.category === 'synths' && sound.pitched) return { ...base, lpf: 4000, decay: 0.2, sustain: 0.4, release: 0.1, gain: 0.5 };
  if (sound.category === 'instruments' || sound.category === 'synths') return base;
  // Notes of a riff overlap on purpose, so only single hits cut each other off.
  return sound.pitched ? { ...base, clip: 1 } : { ...base, cut: CUT, clip: 1 };
}

/** Play a sound: one hit, or three rising notes for things that play melodies. */
export function previewSound(sound: Sound, variation = 0): Promise<void> {
  const id = ++latest;
  return attempt(id, () => playSound(id, sound, variation));
}

async function playSound(id: number, sound: Sound, variation: number): Promise<void> {
  const value = valueOf(sound, variation);
  const root = sound.role === 'bass' ? 36 : 60;
  const notes = sound.pitched ? [0, 3, 7].map((step, i) => ({ value: { ...value, note: root + step }, at: 0.03 + i * 0.16, len: i === 2 ? 0.5 : 0.15 })) : null;
  if (!notes) {
    const len = sound.role === 'noise' ? 0.15 : sound.category === 'instruments' ? 1 : 4;
    if (!(await trigger(value, 0.03, len)) && id === latest) await trigger(value, 0.03, len);
    return;
  }
  const play = () => Promise.all(notes.map((n) => trigger(n.value, n.at, n.len)));
  if (!(await play()).every(Boolean) && id === latest) await play();
}

const BEAT: Record<string, number[]> = {
  bd: [0, 6, 8],
  sd: [4, 12],
  cp: [12],
  hh: [0, 2, 4, 6, 8, 10, 12],
  oh: [14],
  rim: [7],
};
const FALLBACK: Record<string, string[]> = { bd: ['lt'], sd: ['rim', 'cp'], hh: ['sh', 'cb', 'rd', 'perc'] };

/** One bar on this machine, so you hear the kit working together. */
export function previewKit(machine: Machine): Promise<void> {
  const id = ++latest;
  return attempt(id, () => playBeat(id, machine));
}

async function playBeat(id: number, machine: Machine): Promise<void> {
  const step = 60 / 112 / 4;
  const has = (p: string) => machine.parts.some((x) => x.part === p);
  const hits: { s: string; at: number; gain: number }[] = [];
  const used = new Set<string>();
  for (const [wanted, steps] of Object.entries(BEAT)) {
    const part = has(wanted) ? wanted : FALLBACK[wanted]?.find((p) => has(p) && !used.has(p));
    if (!part || used.has(part)) continue;
    used.add(part);
    for (const n of steps) hits.push({ s: `${machine.id}_${part}`, at: 0.05 + n * step, gain: wanted === 'bd' ? 0.9 : 0.6 });
  }
  if (!hits.length) return playSound(id, machine.parts[0], 0);
  // Fetch every file first: a beat with half its drums still loading tells you nothing.
  await Promise.all([...new Set(hits.map((h) => h.s))].map((s) => playEvent({ s, gain: 0 }, getAudioContext().currentTime + 0.01, 0.01)));
  if (id !== latest) return;
  await Promise.all(hits.map((h) => playEvent({ s: h.s, gain: h.gain }, getAudioContext().currentTime + h.at, 0.2)));
}

const LOAD_LIMIT = 6000;

/** Fetches what these events need by playing them silently once. Rejects if that fails or takes too long. */
export async function loadSoundsOf(haps: { value: Record<string, unknown> }[]): Promise<void> {
  const wanted = new Map(haps.map((h) => [`${h.value.s} ${h.value.note}`, h.value]));
  for (const value of wanted.values()) if (!soundMap.get()[String(value.s ?? 'triangle').toLowerCase()]) throw new Error(`no sound ${value.s}`);
  const ac = getAudioContext();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('sounds took too long')), LOAD_LIMIT)));
  const all = Promise.all([...wanted.values()].map((value) => playEvent({ ...value, gain: 0 }, ac.currentTime + 0.01, 0.01)));
  await Promise.race([all, late]).finally(() => clearTimeout(timer));
}
