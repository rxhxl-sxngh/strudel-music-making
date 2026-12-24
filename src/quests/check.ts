/**
 * The quest checker. It asks a pattern for its events (no audio involved),
 * does the same for the target, and compares the two lane by lane, the way a
 * unit test compares actual with expected.
 */
import type { Lane, Quest } from './quests';

export interface Ev {
  /** Start and end in cycles (bars). */
  begin: number;
  end: number;
  sound: string;
  midi: number | null;
  value: Record<string, unknown>;
}

/** Events by layer label. Code without labels is one layer named ''. */
export type Layers = Map<string, Ev[]>;

export type MarkState = 'hit' | 'missing' | 'extra';

export interface Mark {
  begin: number;
  end: number;
  midi: number | null;
  state: MarkState;
}

export interface LaneResult {
  lane: Lane;
  pass: boolean;
  /** One line, like a test runner's message. */
  message: string;
  marks: Mark[];
  /** For 'param' lanes: the values found, so the panel can place them on a scale. */
  values?: number[];
}

/** Every event that starts within the first `bars` cycles. */
export function eventsOf(pattern: any, bars: number, toMidi: (value: unknown) => number | null): Ev[] {
  const out: Ev[] = [];
  for (const h of pattern.queryArc(0, bars)) {
    if (!h.hasOnset()) continue;
    const value = h.value && typeof h.value === 'object' ? h.value : { s: String(h.value) };
    if (value.gain !== undefined && Number(value.gain) === 0) continue;
    const midi = toMidi(value);
    out.push({
      begin: h.whole.begin.valueOf(),
      end: h.whole.end.valueOf(),
      sound: String(value.s ?? value.sound ?? ''),
      midi: midi === null ? null : Math.round(midi),
      value,
    });
  }
  return out.sort((a, b) => a.begin - b.begin);
}

/**
 * Records what each labelled block passes to Strudel's `.p()` during one
 * evaluation, before mute, solo or song mode change it. Strudel installs a
 * fresh `.p` for every evaluation, so the wrapper never stacks up.
 */
export function capturePatterns(Pattern: any): Map<string, any> {
  const found = new Map<string, any>();
  const original = Pattern.prototype.p;
  Pattern.prototype.p = function (this: any, id: unknown) {
    const name = String(id);
    // `_drums:` and `drums_:` are muted in the code; `$:` blocks all share one name.
    if (!name.startsWith('_') && !name.endsWith('_')) found.set(name.includes('$') ? `${name}${found.size}` : name, this);
    return original.call(this, id);
  };
  return found;
}

// 5040 divides evenly by 2 to 10, so triplets and quintuplets survive rounding.
const tick = (t: number) => Math.round(t * 5040);
const pitchClass = (m: number) => ((m % 12) + 12) % 12;

function keyOf(lane: Lane, e: { begin: number; midi: number | null }): string {
  if (lane.kind === 'hits' || e.midi === null) return String(tick(e.begin));
  return `${tick(e.begin)}/${lane.kind === 'notes' && lane.anyOctave ? pitchClass(e.midi) : e.midi}`;
}

const pick = (lane: Lane, events: Ev[]) =>
  lane.kind === 'hits' ? events.filter((e) => lane.sound.test(e.sound)) : events.filter((e) => e.midi !== null);

/** Pairs up target and actual events; duplicates of the same event count once. */
function diff(lane: Lane, target: Ev[], actual: Ev[]): Mark[] {
  const want = new Map(target.map((e) => [keyOf(lane, e), e]));
  const got = new Map(actual.map((e) => [keyOf(lane, e), e]));
  const mark = (e: Ev, state: MarkState): Mark => ({ begin: e.begin, end: e.end, midi: e.midi, state });
  return [
    ...[...want].map(([k, e]) => mark(e, got.has(k) ? 'hit' : 'missing')),
    ...[...got].filter(([k]) => !want.has(k)).map(([, e]) => mark(e, 'extra')),
  ].sort((a, b) => a.begin - b.begin);
}

const wrong = (marks: Mark[]) => marks.filter((m) => m.state !== 'hit').length;

/** The layer with the expected label or, if the player named it differently, the closest match. */
function findEvents(lane: Lane, target: Ev[], layers: Layers): Ev[] {
  if (lane.kind === 'hits') return pick(lane, [...layers.values()].flat());
  const named = layers.get(lane.layer);
  if (named) return lane.kind === 'bars' ? named : pick(lane, named);
  let best: Ev[] = [];
  let score = Infinity;
  for (const events of layers.values()) {
    const candidate = lane.kind === 'bars' ? events : pick(lane, events);
    if (!candidate.length) continue;
    const s = wrong(diff(lane, target, candidate));
    if (s < score) [best, score] = [candidate, s];
  }
  return best;
}

const FRACTIONS: [number, string][] = [
  [0, ''],
  [0.25, '¼'],
  [1 / 3, '⅓'],
  [0.5, '½'],
  [2 / 3, '⅔'],
  [0.75, '¾'],
];

/** "beat 2½" or "bar 3, beat 1": positions counted from one, as musicians do. */
export function position(t: number, bars: number): string {
  const at = tick(t) / 5040;
  const bar = Math.floor(at);
  const beat = (at - bar) * 4;
  const whole = Math.floor(beat + 1e-3);
  const frac = FRACTIONS.find(([f]) => Math.abs(beat - whole - f) < 2e-3);
  const text = `beat ${frac ? `${whole + 1}${frac[1]}` : (beat + 1).toFixed(2)}`;
  return bars > 1 ? `bar ${bar + 1}, ${text}` : text;
}

function list(marks: Mark[], bars: number): string {
  const places = [...new Set(marks.map((m) => position(m.begin, bars)))];
  const shown = places.slice(0, 2).join(' and ');
  return places.length > 2 ? `${shown} (+${places.length - 2} more)` : shown;
}

/** Runs of consecutive bars, counted from one: "1–2, 5". */
export function barRanges(on: boolean[]): string {
  const parts: string[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue;
    let j = i;
    while (on[j + 1]) j++;
    parts.push(i === j ? `${i + 1}` : `${i + 1}–${j + 1}`);
    i = j;
  }
  return parts.join(', ') || 'none';
}

export const barsPlayed = (events: { begin: number }[], bars: number) =>
  Array.from({ length: bars }, (_, b) => events.some((e) => Math.floor(e.begin + 1e-6) === b));

function checkLane(lane: Lane, bars: number, target: Layers, actual: Layers): LaneResult {
  const wantAll = target.get(lane.layer) ?? [];
  const want = lane.kind === 'bars' ? wantAll : pick(lane, wantAll);
  const got = findEvents(lane, want, actual);

  if (lane.kind === 'param') {
    const values = [...new Set(got.map((e) => Number(e.value[lane.key])))].filter(Number.isFinite);
    const unset = !values.length || got.some((e) => e.value[lane.key] === undefined);
    const out = values.find((v) => v < lane.min || v > lane.max);
    const range = `${lane.min}–${lane.max} ${lane.unit}`;
    const message = !got.length
      ? `no ${lane.layer} is playing yet`
      : unset
        ? `expected .${lane.fn}(${lane.min} to ${lane.max}), none found`
        : out !== undefined
          ? `expected ${range}, got ${Math.round(out)}`
          : `${values.map(Math.round).join(', ')} ${lane.unit}`;
    return { lane, pass: got.length > 0 && !unset && out === undefined, message, marks: [], values };
  }

  if (lane.kind === 'bars') {
    const w = barsPlayed(want, bars);
    const g = barsPlayed(got, bars);
    const marks: Mark[] = [];
    w.forEach((on, b) => {
      if (on || g[b]) marks.push({ begin: b, end: b + 1, midi: null, state: on && g[b] ? 'hit' : on ? 'missing' : 'extra' });
    });
    const pass = wrong(marks) === 0;
    const message = pass ? `plays in bars ${barRanges(w)}` : `expected bars ${barRanges(w)}, got ${barRanges(g)}`;
    return { lane, pass, message, marks };
  }

  const marks = diff(lane, want, got);
  const missing = marks.filter((m) => m.state === 'missing');
  const extra = marks.filter((m) => m.state === 'extra');
  const hits = marks.length - missing.length - extra.length;
  const noun = lane.kind === 'hits' ? 'hits' : 'notes';
  const problems: string[] = [];
  if (missing.length) problems.push(`missing at ${list(missing, bars)}`);
  if (extra.length) problems.push(`unexpected at ${list(extra, bars)}`);
  const pass = !problems.length && hits > 0;
  const total = hits + missing.length;
  return { lane, pass, marks, message: pass ? `all ${total} ${noun} match` : `${hits} of ${total}, ${problems.join('; ')}` };
}

export function checkQuest(quest: Quest, target: Layers, actual: Layers): LaneResult[] {
  return quest.lanes.map((lane) => checkLane(lane, quest.bars, target, actual));
}
