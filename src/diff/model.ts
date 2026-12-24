/**
 * Edit diff: which notes an edit added, removed or altered.
 *
 * Both versions of the song are asked for their events over the same stretch
 * of loops, and events are matched on when they start, what sound they are and
 * what pitch they play. A match with different settings (gain, lpf, length…)
 * counts as altered. Nothing here touches audio or the page.
 */

/** Loops to look ahead for the first difference, so an edit deep inside `<a b c d>` is still found. */
export const LOOKAHEAD = 8;

export interface Note {
  /** Start, sound and pitch as one string: equal keys mean "the same note". */
  key: string;
  at: number;
  name: string;
  /** What it is matched and grouped by. Unlike the name, two layers never share it. */
  lane: string;
  midi: number | null;
  /** Everything else that shapes the note, for spotting altered ones. */
  props: Record<string, string | number>;
  hap: Hap;
}

/**
 * What a note is called and which lane it is on; without a lane, the name is it.
 * `sound` is for lanes that don't stand for one sound: it is then a setting like any other.
 */
export type Identify = (hap: Hap) => { name: string; lane?: string; midi: number | null; sound?: string };

export interface Altered {
  note: Note;
  /** Setting name to its [before, after] values; undefined when it wasn't set. */
  changes: Record<string, [string | number | undefined, string | number | undefined]>;
}

export interface Diff {
  /** The stretch of song the difference is shown for, in cycles. */
  from: number;
  to: number;
  added: Note[];
  removed: Note[];
  altered: Altered[];
  /** Share of notes that are the same in both versions over the whole look-ahead, 0 to 1. */
  kept: number;
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
/** Settings that are part of a note's identity or only affect how it is drawn. */
const IDENTITY = new Set(['s', 'sound', 'bank', 'note', 'freq', 'color']);

/** Strudel stores some settings under another name than the one people type. */
const TYPED_AS: Record<string, string> = { cutoff: 'lpf', resonance: 'lpq', hcutoff: 'hpf', hresonance: 'hpq', bandf: 'bpf', bandq: 'bpq' };

export function noteKey(hap: Hap, identify: Identify): string {
  const { name, lane = name, midi } = identify(hap);
  return `${round(hap.whole!.begin.valueOf()).toFixed(4)}|${lane}|${midi === null ? '' : round(midi)}`;
}

function propsOf(hap: Hap, midi: number | null, sound?: string): Note['props'] {
  const { begin, end } = hap.whole!;
  const props: Note['props'] = { length: round(end.valueOf() - begin.valueOf()) };
  if (sound !== undefined) props.sound = sound;
  if (hap.value && typeof hap.value === 'object') {
    for (const [k, v] of Object.entries(hap.value)) {
      // For synths `n` is already the pitch; for samples it picks the variant.
      if (IDENTITY.has(k) || (k === 'n' && midi !== null && hap.value.note === undefined)) continue;
      const name = TYPED_AS[k] ?? k;
      if (typeof v === 'number') props[name] = round(v);
      else if (typeof v === 'string') props[name] = v;
    }
  }
  return props;
}

/** The notes a pattern starts between two points in the song. */
export function notesOf(pattern: { queryArc(a: number, b: number): Hap[] }, from: number, to: number, identify: Identify): Note[] {
  return pattern
    .queryArc(from, to)
    .filter((h) => h.whole && h.hasOnset())
    .map((hap) => {
      const { name, lane = name, midi, sound } = identify(hap);
      return { key: noteKey(hap, identify), at: hap.whole!.begin.valueOf(), name, lane, midi, props: propsOf(hap, midi, sound), hap };
    });
}

function changesBetween(a: Note, b: Note): Altered['changes'] | null {
  const out: Altered['changes'] = {};
  for (const k of new Set([...Object.keys(a.props), ...Object.keys(b.props)])) {
    if (a.props[k] !== b.props[k]) out[k] = [a.props[k], b.props[k]];
  }
  return Object.keys(out).length ? out : null;
}

export function diffNotes(before: Note[], after: Note[], from: number): Diff {
  const old = new Map<string, Note[]>();
  for (const n of before) {
    if (n.at < from) continue;
    const list = old.get(n.key);
    if (list) list.push(n);
    else old.set(n.key, [n]);
  }
  const added: Note[] = [];
  const altered: Altered[] = [];
  let same = 0;
  let total = 0;
  for (const n of after) {
    if (n.at < from) continue;
    total++;
    const list = old.get(n.key);
    if (!list?.length) {
      added.push(n);
      continue;
    }
    same++;
    // Two of the same note at once: pair up identical ones first.
    const exact = list.findIndex((o) => !changesBetween(o, n));
    const [match] = list.splice(Math.max(exact, 0), 1);
    const changes = changesBetween(match, n);
    if (changes) altered.push({ note: n, changes });
  }
  const removed = [...old.values()].flat();
  total += removed.length;

  // Show one loop from here, or up to the end of the loop with the first difference.
  const first = Math.min(...[...added, ...removed, ...altered.map((a) => a.note)].map((n) => n.at));
  const to = first < from + 1 || !Number.isFinite(first) ? from + 1 : Math.floor(first) + 1;
  const inside = (n: Note) => n.at < to;
  return {
    from,
    to,
    added: added.filter(inside),
    removed: removed.filter(inside),
    altered: altered.filter((a) => inside(a.note)),
    kept: total ? same / total : 1,
  };
}

/** How much of the longer text is an untouched start and end around one edited region, 0 to 1. */
export function untouched(a: string, b: string): number {
  const short = Math.min(a.length, b.length);
  let head = 0;
  while (head < short && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < short - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return (head + tail) / Math.max(a.length, b.length, 1);
}

/** Loading a different song isn't an edit, and a diff of two songs is only noise. */
export function isEdit(before: string, after: string, diff: Diff): boolean {
  return diff.kept >= 0.25 || untouched(before, after) >= 0.4;
}

export interface Row {
  kind: 'added' | 'removed' | 'altered';
  name: string;
  count: number;
  detail: string;
}

const show = (v: string | number | undefined) => (v === undefined ? 'unset' : String(v));

/** One line per lane, like the lines of a `git diff`. */
export function summarize(diff: Diff, pitchName: (midi: number) => string): Row[] {
  const rows = new Map<string, Row & { pitches: Set<string>; details: Set<string> }>();
  const row = (kind: Row['kind'], n: Note) => {
    const id = `${kind}|${n.lane}`;
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { kind, name: n.name, count: 0, detail: '', pitches: new Set(), details: new Set() }));
    r.count++;
    return r;
  };
  for (const kind of ['added', 'removed'] as const) {
    for (const n of diff[kind]) {
      const r = row(kind, n);
      if (n.midi !== null) r.pitches.add(pitchName(n.midi));
    }
  }
  for (const { note, changes } of diff.altered) {
    const r = row('altered', note);
    for (const [k, [a, b]] of Object.entries(changes)) r.details.add(`${k} ${show(a)} → ${show(b)}`);
  }
  return [...rows.values()].map(({ kind, name, count, pitches, details }) => {
    let detail = '';
    if (pitches.size) detail = [...pitches].slice(0, 5).join(' ') + (pitches.size > 5 ? ' …' : '');
    if (details.size === 1) detail = [...details][0];
    else if (details.size) detail = [...new Set([...details].map((d) => d.split(' ')[0]))].join(', ');
    return { kind, name, count, detail };
  });
}
