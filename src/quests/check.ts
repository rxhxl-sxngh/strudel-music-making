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
  /** How much of its row it fills, 0 to 1: loudness, or how often it plays. */
  level?: number;
  /** For 'ramp' lanes: the control's value. */
  value?: number;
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
 * evaluation, before mute or solo change it. Strudel installs a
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
  'sound' in lane
    ? events.filter((e) => lane.sound.test(e.sound) && !(lane.kind === 'hits' && Math.floor(e.begin + 1e-6) === lane.free))
    : events.filter((e) => e.midi !== null);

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
  if ('sound' in lane) return pick(lane, [...layers.values()].flat());
  // Random hats would make every bar different, so without its label the beat is whatever has the kick in it.
  if (lane.kind === 'differs') return layers.get(lane.layer) ?? [...layers.values()].filter((events) => events.some((e) => /bd$/.test(e.sound))).flat();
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

// ---- lanes that check a property, because there is no single right answer

type LaneOf<K extends Lane['kind']> = Extract<Lane, { kind: K }>;

const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v ?? NaN)) ? Number(v) : fallback);
/** How loud an event is, with the volume Strudel uses when none is set. */
const loudness = (e: Ev) => num(e.value.gain, 0.8) * num(e.value.velocity, 1) * num(e.value.postgain, 1);

/** The step an event belongs to, counted from bar 1, and how late it is as a share of that step. */
function slotOf(e: Ev, slots: number): { slot: number; late: number } {
  const at = e.begin * slots;
  const slot = Math.floor(at + 0.05);
  return { slot, late: at - slot };
}

const slotMark = (slot: number, slots: number, state: MarkState, more: Partial<Mark> = {}): Mark => ({ begin: slot / slots, end: (slot + 1) / slots, midi: null, state, ...more });

function checkAccent(lane: LaneOf<'accent'>, bars: number, got: Ev[]): LaneResult {
  const loud = new Map<number, number>();
  for (const e of got) {
    const { slot } = slotOf(e, lane.slots);
    loud.set(slot, Math.max(loud.get(slot) ?? 0, loudness(e)));
  }
  const top = Math.max(...loud.values(), 1e-6);
  const marks: Mark[] = [];
  let right = 0;
  for (let slot = 0; slot < bars * lane.slots; slot++) {
    const first = slot % 2 === 0;
    const [a, b] = first ? [loud.get(slot), loud.get(slot + 1)] : [loud.get(slot - 1), loud.get(slot)];
    const mine = first ? a : b;
    const ok = a !== undefined && b !== undefined && a >= b * lane.ratio;
    if (ok && first) right++;
    if (mine !== undefined) marks.push(slotMark(slot, lane.slots, ok ? 'hit' : 'extra', { level: mine / top }));
    // On top of a hit at the wrong volume, so both heights can be seen.
    if (!ok) marks.push(slotMark(slot, lane.slots, 'missing', { level: first ? 1 : 0.4 }));
  }
  const pairs = (bars * lane.slots) / 2;
  const absent = bars * lane.slots - loud.size;
  const pass = right === pairs;
  const message = !loud.size
    ? `no ${lane.name} are playing yet`
    : absent
      ? `${bars * lane.slots - absent} of ${bars * lane.slots} ${lane.name} are playing. The quiet ones should still be heard`
      : pass
        ? `all ${pairs} pairs go loud, soft`
        : `${right} of ${pairs} pairs go loud, soft`;
  return { lane, pass, message, marks };
}

function checkSwing(lane: LaneOf<'swing'>, bars: number, want: Ev[], got: Ev[]): LaneResult {
  const [min, max] = lane.late;
  const found = new Map<number, { e: Ev; ok: boolean; late: number }>();
  for (const e of got) {
    const { slot, late } = slotOf(e, lane.slots);
    const ok = slot % 2 ? late >= min && late <= max : Math.abs(late) < 0.02;
    if (!found.has(slot) || !ok) found.set(slot, { e, ok, late });
  }
  const bad = [...found].filter(([, f]) => !f.ok).sort(([a], [b]) => a - b);
  const total = bars * lane.slots;
  const marks: Mark[] = [];
  for (const w of want) if (!found.get(slotOf(w, lane.slots).slot)?.ok) marks.push({ begin: w.begin, end: w.end, midi: null, state: 'missing' });
  for (const { e, ok } of found.values()) marks.push({ begin: e.begin, end: e.end, midi: null, state: ok ? 'hit' : 'extra' });
  const pass = !bad.length && found.size === total;
  let message = pass ? `every second one is late, by ${Math.round([...found].find(([s]) => s % 2)![1].late * 100)}% of a step` : `${found.size} of ${total} ${lane.name} are playing`;
  if (!found.size) message = `no ${lane.name} are playing yet`;
  else if (found.size === total && bad.length) {
    // A first one that moved is the bigger clue: usually the pairs were counted wrong.
    const [slot, { e, late }] = bad.find(([s]) => s % 2 === 0) ?? bad[0];
    const where = position(e.begin, bars);
    message = slot % 2 ? `${late < min ? 'not late enough' : 'too late'} at ${where}` : `the first of a pair should be on the grid, but it is late at ${where}`;
  }
  return { lane, pass, message, marks };
}

function checkChance(lane: LaneOf<'chance'>, got: Ev[]): LaneResult {
  const { slots, over } = lane;
  const played = Array.from({ length: over }, () => new Set<number>());
  for (const e of got) {
    const { slot } = slotOf(e, slots);
    played[Math.floor(slot / slots)]?.add(slot % slots);
  }
  const share = played.reduce((n, b) => n + b.size, 0) / (slots * over);
  const kinds = new Set(played.map((b) => [...b].sort((x, y) => x - y).join())).size;
  const often = Array.from({ length: slots }, (_, s) => played.filter((b) => b.has(s)).length / over);
  const pass = share >= lane.keep[0] && share <= lane.keep[1] && kinds >= lane.different;
  const marks = often.flatMap((level, s) => [
    ...(level ? [slotMark(s, slots, pass ? 'hit' : 'extra', { level })] : []),
    ...(pass ? [] : [slotMark(s, slots, 'missing', { level: 0.75 })]),
  ]);
  const percent = `${Math.round(share * 100)}%`;
  const message = !share
    ? `no ${lane.name} are playing yet`
    : pass
      ? `in ${over} test bars, ${percent} of the ${lane.name} played, in ${kinds} different ways`
      : share > lane.keep[1]
        ? `in ${over} test bars, ${percent} of the ${lane.name} played. Drop some more`
        : share < lane.keep[0]
          ? `in ${over} test bars, only ${percent} of the ${lane.name} played. Drop fewer`
          : `${over} test bars came out in only ${kinds} different ${kinds === 1 ? 'way' : 'ways'}. Let chance decide`;
  return { lane, pass, message, marks };
}

function checkDiffers(lane: LaneOf<'differs'>, got: Ev[]): LaneResult {
  const inBar = (b: number) => got.filter((e) => Math.floor(e.begin + 1e-6) === b);
  const look = (b: number) => JSON.stringify(inBar(b).map((e) => [tick(e.begin - b), tick(e.end - e.begin), JSON.stringify(e.value)].join()).sort());
  const pass = inBar(lane.from).length > 0 && look(lane.bar) !== look(lane.from);
  const marks: Mark[] = inBar(lane.bar).map((e) => ({ begin: e.begin, end: e.end, midi: null, state: pass ? 'hit' : 'extra' }));
  if (!pass) marks.unshift({ begin: lane.bar, end: lane.bar + 1, midi: null, state: 'missing' });
  return { lane, pass, marks, message: pass ? `bar ${lane.bar + 1} is different` : `bar ${lane.bar + 1} is the same as bar ${lane.from + 1}` };
}

function checkRamp(lane: LaneOf<'ramp'>, bars: number, want: Ev[], got: Ev[]): LaneResult {
  const { key, unit } = lane;
  const once = (events: Ev[]) => [...new Map(events.filter((e) => Number.isFinite(num(e.value[key], NaN))).map((e) => [tick(e.begin), e])).values()];
  const mine = once(got);
  const levels = Array.from({ length: bars + 1 }, (_, b) => {
    const here = mine.filter((e) => Math.floor(e.begin + 1e-6) === b).map((e) => Number(e.value[key]));
    return here.length ? here.reduce((x, y) => x + y) / here.length : null;
  });
  const during = levels.slice(0, bars);
  const heard = during.filter((v) => v !== null);
  // The first bar that goes down, or that plays without the control.
  const falls = during.findIndex((v, b) => b > 0 && v !== null && during.slice(0, b).some((u) => u !== null && v < u * 0.98));
  const values = mine.filter((e) => e.begin < bars).map((e) => Number(e.value[key]));
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const after = levels[bars];
  const last = heard[heard.length - 1] ?? 0;
  const text = (v: number) => `${Math.round(v)} ${unit}`;
  let message = '';
  if (!got.length) message = `no ${lane.layer} are playing yet`;
  else if (!values.length) message = `expected .${lane.fn}(...), none found`;
  else if (got.some((e) => e.value[key] === undefined)) message = `some ${lane.layer} have no .${lane.fn}()`;
  else if (high === low) message = `it stays at ${text(low)}`;
  else if (falls > 0) message = `it falls again in bar ${falls + 1}`;
  else if (low >= lane.from) message = `starts at ${text(low)}, expected less than ${lane.from}`;
  else if (high <= lane.to) message = `only gets to ${text(high)}, expected more than ${lane.to}`;
  else if (after === null || after > last / 2) message = `it should be back down in bar ${bars + 1}, when the climb starts again`;
  const pass = !message;
  const marks: Mark[] = pass ? [] : once(want).filter((e) => e.begin < bars).map((e) => ({ begin: e.begin, end: e.end, midi: null, state: 'missing', value: Number(e.value[key]) }));
  for (const e of mine) if (e.begin < bars) marks.push({ begin: e.begin, end: e.end, midi: null, state: pass ? 'hit' : 'extra', value: Number(e.value[key]) });
  return { lane, pass, marks, message: message || `climbs from ${text(low)} to ${text(high)}, then starts again` };
}

/** How many bars of the player's pattern the quest's tests need to see. */
export const barsToHear = (quest: Quest) =>
  Math.max(...quest.lanes.map((l) => (l.kind === 'chance' ? l.over : l.kind === 'ramp' ? quest.bars + 1 : quest.bars)));

function checkLane(lane: Lane, bars: number, all: Layers, heard: Layers): LaneResult {
  const upTo = (layers: Layers, end: number): Layers => new Map([...layers].map(([id, events]) => [id, events.filter((e) => e.begin < end - 1e-6)]));
  if (lane.kind === 'chance') return checkChance(lane, findEvents(lane, [], heard));
  if (lane.kind === 'ramp') {
    const want = pick(lane, all.get(lane.layer) ?? []);
    return checkRamp(lane, bars, want, findEvents(lane, want, heard));
  }
  const [target, actual] = [upTo(all, bars), upTo(heard, bars)];
  if (lane.kind === 'accent') return checkAccent(lane, bars, findEvents(lane, [], actual));
  if (lane.kind === 'swing') return checkSwing(lane, bars, pick(lane, target.get(lane.layer) ?? []), findEvents(lane, [], actual));
  if (lane.kind === 'differs') return checkDiffers(lane, findEvents(lane, [], actual));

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
