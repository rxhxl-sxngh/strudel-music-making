/**
 * The arrangement model: song sections laid out in bars, and which layer
 * plays in which section. One Strudel cycle is treated as one bar, which is
 * what `setcpm(bpm/4)` gives you.
 *
 * The workflow it encodes is the one producers use to get out of the
 * "8-bar loop trap": build one full loop with every part playing, then lay
 * out a song form and take parts away section by section (subtractive
 * arrangement), checking the energy curve as you go.
 */

export type Role = 'drums' | 'perc' | 'bass' | 'chords' | 'lead';

export const roleLabels: Record<Role, string> = {
  drums: 'drums',
  perc: 'hats & perc',
  bass: 'bass',
  chords: 'chords',
  lead: 'melody',
};

/** How much a role adds to the felt energy of a section when it plays. */
const roleWeight: Record<Role, number> = { drums: 1, bass: 0.9, perc: 0.6, chords: 0.55, lead: 0.7 };

export interface SectionSpec {
  name: string;
  bars: number;
  roles: Role[];
  /** The energy (0 to 1) this section usually has in the reference form. */
  energy: number;
}

export interface Template {
  id: string;
  name: string;
  blurb: string;
  sections: SectionSpec[];
}

const ALL: Role[] = ['drums', 'perc', 'bass', 'chords', 'lead'];

export const templates: Template[] = [
  {
    id: 'club',
    name: 'Club track',
    blurb: 'Long DJ-friendly intro, a build, a drop, a breakdown to reset the ear, a bigger second drop.',
    sections: [
      { name: 'Intro', bars: 16, roles: ['drums', 'perc'], energy: 0.35 },
      { name: 'Build', bars: 8, roles: ['perc', 'chords', 'lead'], energy: 0.6 },
      { name: 'Drop', bars: 16, roles: ALL, energy: 0.95 },
      { name: 'Breakdown', bars: 8, roles: ['chords', 'lead'], energy: 0.3 },
      { name: 'Build', bars: 8, roles: ['perc', 'chords', 'lead', 'bass'], energy: 0.7 },
      { name: 'Drop', bars: 16, roles: ALL, energy: 1 },
      { name: 'Outro', bars: 16, roles: ['drums', 'perc'], energy: 0.35 },
    ],
  },
  {
    id: 'pop',
    name: 'Pop song',
    blurb: 'Verse and chorus trade places; the chorus is the peak and comes back three times.',
    sections: [
      { name: 'Intro', bars: 4, roles: ['chords'], energy: 0.25 },
      { name: 'Verse', bars: 8, roles: ['drums', 'bass', 'chords'], energy: 0.5 },
      { name: 'Chorus', bars: 8, roles: ALL, energy: 0.85 },
      { name: 'Verse', bars: 8, roles: ['drums', 'perc', 'bass', 'chords'], energy: 0.55 },
      { name: 'Chorus', bars: 8, roles: ALL, energy: 0.9 },
      { name: 'Bridge', bars: 8, roles: ['chords', 'lead', 'bass'], energy: 0.45 },
      { name: 'Chorus', bars: 8, roles: ALL, energy: 1 },
      { name: 'Outro', bars: 4, roles: ['chords', 'lead'], energy: 0.25 },
    ],
  },
  {
    id: 'beat',
    name: 'Beat tape',
    blurb: 'Short and loop-based: an A part and a fuller B part that alternate, like a lo-fi or hip-hop beat.',
    sections: [
      { name: 'Intro', bars: 4, roles: ['chords'], energy: 0.3 },
      { name: 'A', bars: 8, roles: ['drums', 'perc', 'bass', 'chords'], energy: 0.65 },
      { name: 'B', bars: 8, roles: ALL, energy: 0.85 },
      { name: 'A', bars: 8, roles: ['drums', 'bass', 'chords'], energy: 0.6 },
      { name: 'B', bars: 8, roles: ALL, energy: 0.9 },
      { name: 'Outro', bars: 4, roles: ['chords', 'lead'], energy: 0.3 },
    ],
  },
  {
    id: 'ambient',
    name: 'Slow bloom',
    blurb: 'One long rise and fall. Parts arrive one at a time and leave in reverse.',
    sections: [
      { name: 'Dawn', bars: 8, roles: ['chords'], energy: 0.2 },
      { name: 'Rise', bars: 8, roles: ['chords', 'lead'], energy: 0.45 },
      { name: 'Bloom', bars: 16, roles: ['chords', 'lead', 'bass', 'perc'], energy: 0.75 },
      { name: 'Peak', bars: 8, roles: ALL, energy: 0.9 },
      { name: 'Fade', bars: 8, roles: ['chords', 'lead'], energy: 0.3 },
    ],
  },
];

/** What each kind of section is for, shown as a tip on its header. */
export const sectionTips: Record<string, string> = {
  Intro: 'Start sparse so there is somewhere to go. Club intros stay minimal so DJs can mix in.',
  Build: 'Raise tension: add percussion, open filters, hold back the kick and bass so the drop hits.',
  Drop: 'The peak. Everything plays, and the kick and bass come back together.',
  Breakdown: 'Strip back to chords and melody. Resetting the ear makes the next drop feel bigger.',
  Outro: 'Mirror the intro and wind down.',
  Verse: 'Tells the story. Lighter than the chorus so the chorus can lift.',
  Chorus: 'The hook and the high point. Usually every part plays.',
  Bridge: 'Something different before the last chorus: drop the drums or change the chords.',
  A: 'The main loop.',
  B: 'A fuller variation of the main loop.',
  Dawn: 'One part alone.',
  Rise: 'Add one part at a time.',
  Bloom: 'Most parts playing.',
  Peak: 'Everything at once.',
  Fade: 'Take parts away in reverse order.',
};

export interface Layer {
  key: string;
  label: string;
  role: Role;
  /** Note onsets per bar, measured over the first few bars. */
  density: number;
}

export interface Section {
  name: string;
  bars: number;
  energy: number;
}

// ---- guessing a layer's role from its name and its events

const ROLE_WORDS: [RegExp, Role][] = [
  [/kick|\bbd\b|drum|beat|break/i, 'drums'],
  [/hat|\bhh\b|\boh\b|perc|shak|clap|\bcp\b|rim|tom|ride|crash/i, 'perc'],
  [/bass|sub/i, 'bass'],
  [/chord|pad|key|piano|epiano|organ|harm|string/i, 'chords'],
  [/lead|melod|arp|pluck|hook|vox|voc|jam/i, 'lead'],
];

const KICKS = new Set(['bd', 'kick', 'sd', 'snare']);
const PERC = new Set(['hh', 'oh', 'cp', 'rim', 'perc', 'cr', 'rd', 'lt', 'mt', 'ht', 'sh', 'cb', 'tb']);

const NOTE_NAMES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** MIDI number of a note value like 60, "c3", "eb2" or "f#4"; undefined if it isn't one. */
export function toMidi(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const m = v.trim().toLowerCase().match(/^([a-g])([#sb]*)(-?\d+)?$/);
  if (!m) return undefined;
  let pc = NOTE_NAMES[m[1]];
  for (const acc of m[2]) pc += acc === 'b' ? -1 : 1;
  const octave = m[3] === undefined ? 3 : Number(m[3]);
  return (octave + 1) * 12 + pc;
}

export function hapMidi(hap: Hap): number | undefined {
  const v = hap.value ?? {};
  const fromNote = toMidi(v.note);
  if (fromNote !== undefined) return fromNote;
  if (typeof v.freq === 'number') return 69 + 12 * Math.log2(v.freq / 440);
  return undefined;
}

/** The role a part's name gives away, or null. */
export function roleFromName(label: string): Role | null {
  return ROLE_WORDS.find(([re]) => re.test(label))?.[1] ?? null;
}

export function guessRole(label: string, haps: Hap[]): Role {
  const named = roleFromName(label);
  if (named) return named;

  const sounds = haps.map((h) => String(h.value?.s ?? '')).filter(Boolean);
  const pitched = haps.map(hapMidi).filter((n): n is number => n !== undefined);
  if (!pitched.length && sounds.length) {
    if (sounds.some((s) => KICKS.has(s))) return 'drums';
    if (sounds.every((s) => PERC.has(s))) return 'perc';
    for (const [re, role] of ROLE_WORDS) if (sounds.some((s) => re.test(s))) return role;
    return 'drums';
  }
  if (!pitched.length) return 'lead';

  const avg = pitched.reduce((a, b) => a + b, 0) / pitched.length;
  if (avg < 50) return 'bass';
  // Several notes starting together means chords.
  const onsets = new Map<number, number>();
  for (const h of haps) {
    const t = Math.round((h.whole ?? h.part).begin.valueOf() * 1000);
    onsets.set(t, (onsets.get(t) ?? 0) + 1);
  }
  const stacked = [...onsets.values()].filter((n) => n > 1).length;
  return stacked >= onsets.size / 2 ? 'chords' : 'lead';
}

/** Short name for an unnamed `$:` layer, from the sounds it plays. */
export function nameFromHaps(haps: Hap[]): string {
  const counts = new Map<string, number>();
  for (const h of haps) {
    const v = h.value ?? {};
    const name = String(v.s ?? v.sound ?? (v.note !== undefined || v.n !== undefined ? 'synth' : 'part'));
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);
  return top.join(' ') || 'part';
}

// ---- energy

/** Energy of one section from the layers playing in it, 0 to 1. */
export function sectionEnergy(layers: Layer[], isOn: (layer: Layer) => boolean): number {
  const weight = (l: Layer) => roleWeight[l.role] * (0.6 + 0.4 * Math.min(l.density / 8, 1));
  const total = layers.reduce((a, l) => a + weight(l), 0);
  if (!total) return 0;
  return layers.filter(isOn).reduce((a, l) => a + weight(l), 0) / total;
}

// ---- mini-notation for a list of on/off bars

/** [1,1,1,0,0,1] becomes "<1!3 0!2 1>", the mask that plays a layer in those bars. */
export function barsToMini(bars: boolean[]): string {
  const runs: [number, number][] = [];
  for (const on of bars) {
    const v = on ? 1 : 0;
    const last = runs[runs.length - 1];
    if (last && last[0] === v) last[1]++;
    else runs.push([v, 1]);
  }
  return `<${runs.map(([v, n]) => (n > 1 ? `${v}!${n}` : `${v}`)).join(' ')}>`;
}

// ---- writing an arrangement into code

const BLOCK = /^([A-Za-z_$][\w$]*)\s*:(?!:)/;
/** A mask as barsToMini writes it, such as `<1!16 0 1!8>`, alone on its line. */
const MASK_LINE = /^\s*\.mask\("<[01](?:!\d+)?(?: [01](?:!\d+)?)*>"\)\s*$/;

/**
 * Appends `.mask("<1!8 0!8 …>")` to each top-level `$:`/`name:` block, in
 * order. Returns null if the blocks in the code don't line up with `masks`.
 */
export function writeMasks(code: string, masks: boolean[][]): string | null {
  const lines = code.split('\n');
  const starts: number[] = [];
  lines.forEach((line, i) => {
    const m = line.match(BLOCK);
    if (m && !m[1].startsWith('_') && !m[1].endsWith('_')) starts.push(i);
  });
  if (starts.length !== masks.length) return null;

  const isContinuation = (line: string) => /^\s/.test(line) || /^[.)\]}]/.test(line) || line.trim() === '' || line.startsWith('//');
  // Work bottom-up so earlier line numbers stay valid.
  for (let b = starts.length - 1; b >= 0; b--) {
    let end = starts[b];
    const limit = b + 1 < starts.length ? starts[b + 1] : lines.length;
    for (let i = starts[b] + 1; i < limit && isContinuation(lines[i]); i++) end = i;
    while (end > starts[b] && (lines[end].trim() === '' || lines[end].trim().startsWith('//'))) end--;
    const mask = `  .mask("${barsToMini(masks[b])}")`;
    const always = masks[b].every(Boolean);
    if (always) {
      // Plays everywhere: no mask needed, and drop one written earlier.
      if (MASK_LINE.test(lines[end])) lines.splice(end, 1);
      continue;
    }
    if (MASK_LINE.test(lines[end])) {
      lines[end] = mask;
      continue;
    }
    lines[end] = lines[end].replace(/;\s*$/, '');
    lines.splice(end + 1, 0, mask);
  }
  return lines.join('\n');
}
