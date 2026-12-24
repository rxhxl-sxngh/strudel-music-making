/*
 * Decides which visual instrument a layer plays in Stage mode, from its name
 * and the events it makes. Pure, so it can be tested without a browser.
 */

export type Role = 'drums' | 'bass' | 'chords' | 'melody' | 'texture';
export type DrumKind = 'kick' | 'snare' | 'hat' | 'other';

export interface RoleEvent {
  midi: number | null;
  begin: number;
  end: number;
  sound: string;
}

const NAME_HINTS: [RegExp, Role][] = [
  [/\b(bass|sub|bassline)\b/i, 'bass'],
  [/\b(chords?|pads?|keys|stabs?|harmony)\b/i, 'chords'],
  [/\b(lead|melody|arp|hook|solo|pluck|topline)\b/i, 'melody'],
];

export function drumKind(sound: string): DrumKind {
  const s = sound.toLowerCase();
  if (/bd|kick|^808$/.test(s)) return 'kick';
  if (/sd|sn|cp|clap|rim|rs$/.test(s)) return 'snare';
  if (/hh|hc|ho|oh|ch$|hat|cy|cr|rd|ride|sh$|shaker/.test(s)) return 'hat';
  return 'other';
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

/** Share of onsets where three or more notes start together. */
function chordiness(events: RoleEvent[]): number {
  const at = new Map<string, Set<number>>();
  for (const e of events) {
    const t = e.begin.toFixed(4);
    if (!at.has(t)) at.set(t, new Set());
    at.get(t)!.add(e.midi!);
  }
  return [...at.values()].filter((s) => s.size >= 3).length / at.size;
}

export function roleOf(name: string, events: RoleEvent[]): Role {
  const hint = NAME_HINTS.find(([re]) => re.test(name))?.[1];
  if (!events.length) return hint ?? (/drum|beat|hat|kick|perc/i.test(name) ? 'drums' : 'melody');
  const pitched = events.filter((e) => e.midi !== null);
  if (pitched.length < events.length / 2) {
    const long = median(events.map((e) => e.end - e.begin)) >= 0.75;
    return long && events.every((e) => drumKind(e.sound) === 'other') ? 'texture' : 'drums';
  }
  if (hint) return hint;
  if (chordiness(pitched) >= 0.5) return 'chords';
  return median(pitched.map((e) => e.midi!)) < 48 ? 'bass' : 'melody';
}
