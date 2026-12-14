const PITCH_CLASS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

export function noteNameToMidi(name: string, defaultOctave = 3): number | null {
  const m = /^([a-gA-G])([#bsf]*)(-?\d+)?$/.exec(name.trim());
  if (!m) return null;
  let semis = PITCH_CLASS[m[1].toLowerCase()];
  for (const ch of m[2]) semis += ch === '#' || ch === 's' ? 1 : -1;
  const octave = m[3] !== undefined ? parseInt(m[3], 10) : defaultOctave;
  return (octave + 1) * 12 + semis;
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToName(midi: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const m = Math.round(midi);
  return names[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

export function isBlackKey(midi: number): boolean {
  return [1, 3, 6, 8, 10].includes(((Math.round(midi) % 12) + 12) % 12);
}

const SYNTHS = new Set([
  'sine', 'square', 'triangle', 'sawtooth', 'saw', 'tri', 'sin', 'sqr',
  'supersaw', 'pulse', 'user', 'zzfx', 'z_sine', 'z_square', 'z_triangle', 'z_sawtooth', 'z_tan', 'z_noise',
]);

export function valueToMidi(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return noteNameToMidi(value);
  if (typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.freq === 'number') return freqToMidi(v.freq);
  const nIsPitch = v.s === undefined || SYNTHS.has(String(v.s));
  const note = v.note ?? (nIsPitch ? v.n : undefined);
  if (typeof note === 'number') return Number.isFinite(note) ? note : null;
  if (typeof note === 'string') return noteNameToMidi(note);
  return null;
}
