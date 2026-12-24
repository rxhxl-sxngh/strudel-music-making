import type { Known } from './types.ts';

/** How many typing slips apart two words are: a letter added, dropped, changed, or two swapped. */
export function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** The names a typo most likely stands for, best first. Earlier candidates win ties. */
export function closest(word: string, candidates: Iterable<string>, max = 1): string[] {
  const w = word.toLowerCase();
  // One slip in a short word, more in a long one: further away it would only be a guess.
  const limit = w.length <= 4 ? 1 : w.length <= 7 ? 2 : 3;
  const found: { name: string; d: number; order: number }[] = [];
  let order = 0;
  for (const name of new Set(candidates)) {
    order++;
    if (name === word || Math.abs(name.length - w.length) > limit) continue;
    const d = distance(w, name.toLowerCase());
    // Changing every letter of a two-letter name isn't a typo of it.
    if (d <= limit && d < name.length) found.push({ name, d, order });
  }
  found.sort((a, b) => a.d - b.d || a.order - b.order);
  return found.filter((f) => f.d <= found[0].d + 0.5).slice(0, max).map((f) => f.name);
}

/** The names beginners meet first. They win over obscure ones that are just as close. */
export const COMMON_METHODS = (
  's sound note n gain lpf hpf fast slow room delay pan bank scale struct mask rev jux every off ply euclid ' +
  'attack decay sustain release voicing speed crush distort vowel swing add sub range chop slice degrade sometimes ' +
  'often rarely clip lpq hpq bpf shape delayfeedback delaytime roomsize color pianoroll punchcard scope'
).split(' ');
export const COMMON_GLOBALS = 's sound note n chord stack cat setcpm setcps sine saw square tri rand perlin samples silence'.split(' ');

/** What people call things before they know Strudel's name for it. */
export const METHOD_WORDS: Record<string, string> = {
  volume: 'gain', vol: 'gain', loudness: 'gain', reverb: 'room', verb: 'room', lowpass: 'lpf', lowpassfilter: 'lpf', highpass: 'hpf',
  highpassfilter: 'hpf', reverse: 'rev', speedup: 'fast', faster: 'fast', slowdown: 'slow', slower: 'slow', instrument: 's', distortion: 'distort',
  panning: 'pan', drum: 's', drums: 's', notes: 'note', chords: 'chord', drumkit: 'bank', kit: 'bank', machine: 'bank',
};
export const TEMPO_WORDS = new Set(['setbpm', 'bpm', 'tempo', 'settempo', 'setspeed']);

const SOUND_WORDS: Record<string, string> = {
  kick: 'bd', bassdrum: 'bd', kickdrum: 'bd', snare: 'sd', snaredrum: 'sd', hat: 'hh', hihat: 'hh', hats: 'hh', closedhat: 'hh', openhat: 'oh',
  openhihat: 'oh', clap: 'cp', handclap: 'cp', rimshot: 'rim', crash: 'cr', cymbal: 'cr', ride: 'rd', shaker: 'sh', cowbell: 'cb',
  tambourine: 'tb', tom: 'mt', lowtom: 'lt', hightom: 'ht', keys: 'piano', guitar: 'gm_acoustic_guitar_nylon', strings: 'gm_string_ensemble_1',
  sinewave: 'sine', squarewave: 'square', synth: 'sawtooth',
};
const PLAIN_SOUNDS = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'cr', 'rd', 'lt', 'mt', 'ht', 'piano', 'sawtooth', 'square', 'triangle', 'sine', 'supersaw'];

export const PART_TITLES: Record<string, string> = {
  bd: 'kick drum', sd: 'snare', hh: 'closed hi-hat', oh: 'open hi-hat', cp: 'clap', rim: 'rimshot', cr: 'crash cymbal', rd: 'ride cymbal',
  lt: 'low tom', mt: 'mid tom', ht: 'high tom', sh: 'shaker', cb: 'cowbell', tb: 'tambourine',
};

/** Sounds this word may have meant, best first. */
export function likeSounds(word: string, known: Known, max = 2): string[] {
  const w = word.toLowerCase();
  const plain = w.replace(/[\s_-]|\d+$/g, '');
  const meant = SOUND_WORDS[plain] ?? SOUND_WORDS[plain.replace(/s$/, '')];
  if (meant && known.hasSound(meant)) return [meant];
  // "RolandTR909_bd" and friends only help someone who is typing one of those.
  const names = known.sounds().filter((s) => w.includes('_') || !s.includes('_') || s.startsWith('gm_'));
  const near = closest(w, [...PLAIN_SOUNDS.filter((s) => known.hasSound(s)), ...names], max);
  if (near.length) return near;
  if (plain.length < 4) return [];
  return names
    .filter((s) => s.startsWith('gm_') && s.replaceAll('_', '').includes(plain))
    .sort((a, b) => a.length - b.length)
    .slice(0, max);
}

export const isNumber = (s: string) => /^-?(\d+\.?\d*|\.\d+)$/.test(s);
/** Reads like a note: c, eb4, f#3. */
export const isNoteName = (s: string) => /^[a-g](#{1,2}|b{1,2}|s{1,2}|f{1,2})?-?\d?$/i.test(s);

export const SOLFEGE: Record<string, string> = { do: 'c', re: 'd', mi: 'e', fa: 'f', sol: 'g', la: 'a', si: 'b', ti: 'b' };

/** `a`, `b` or `c` in words. */
export function orList(items: string[]): string {
  const code = items.map((i) => `\`${i}\``);
  return code.length < 2 ? (code[0] ?? '') : `${code.slice(0, -1).join(', ')} or ${code.at(-1)}`;
}
