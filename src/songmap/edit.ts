import { withoutComments } from '../key/songKey.ts';
import type { Change } from '../sounds/insert.ts';
import type { Form } from './forms.ts';
import { isOnAt, readSong, stepAt, type Lane, type Section, type Song } from './model.ts';
import { roleOf } from './roles.ts';
import { songLineChange } from './songLine.ts';

/*
 * What the timeline writes. The code is the only place an arrangement lives:
 * every part gets one `.mask("<1!16 0!8>")` at its end, and a line like
 * `// song: Intro 16, Build 8` names the sections. These functions take code
 * and return edits to it.
 */

/** A form's sections, or a song's. */
export interface Span {
  name: string;
  bars: number;
}

const MAX_SECTION = 64;
const MAX_SONG = 512;

/** [1,1,1,0,0,1] becomes "<1!3 0!2 1>", the mask that plays a part in those bars. */
export function barsToMini(bars: boolean[]): string {
  const runs: [string, number][] = [];
  for (const on of bars) {
    const last = runs[runs.length - 1];
    if (last?.[0] === (on ? '1' : '0')) last[1]++;
    else runs.push([on ? '1' : '0', 1]);
  }
  return `<${runs.map(([v, n]) => (n > 1 ? `${v}!${n}` : v)).join(' ')}>`;
}

export const applyChanges = (code: string, changes: Change[]) =>
  changes.reduceRight((out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to), code);

const spans = (song: Song): Span[] => song.sections.map((s) => ({ name: s.name, bars: s.to - s.from }));

/** Whether the bars of a part's own mask are on, for a whole song. */
function maskBars(lane: Lane, bars: number): boolean[] {
  const mask = lane.gates.find((g) => g.own);
  return Array.from({ length: bars }, (_, bar) => !mask || !stepAt(mask, bar).off);
}

/** The edit that gives a part this mask, or none if it plays throughout. */
function maskChange(code: string, lane: Lane, bars: boolean[]): Change | null {
  if (lane.end === null) return null;
  const mask = `.mask("${barsToMini(bars)}")`;
  if (bars.every(Boolean)) {
    if (!lane.mask) return null;
    let [from] = lane.mask;
    while (/\s/.test(code[from - 1])) from--;
    // What follows on the line must not end up behind a comment.
    const follows = /^[ \t]*[^\s]/.test(code.slice(lane.mask[1]));
    if (follows && code.slice(code.lastIndexOf('\n', from - 1) + 1, from).includes('//')) from = lane.mask[0];
    return { from, to: lane.mask[1], insert: '' };
  }
  if (lane.mask) return code.slice(...lane.mask) === mask ? null : { from: lane.mask[0], to: lane.mask[1], insert: mask };
  // stack(drums, bass): a new line in the middle of the list would hide which part the mask belongs to.
  const before = code.slice(code.lastIndexOf('\n', lane.src[0] - 1) + 1, lane.src[0]);
  if (/,[ \t]*$/.test(before) || /^[ \t]*,[ \t]*[^\s/]/.test(code.slice(lane.end))) return { from: lane.end, to: lane.end, insert: mask };
  const indent = /^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', lane.src[0] - 1) + 1))![0];
  // Leave a comment at the end of the line with the line it is about.
  const comment = /^[ \t]*\/\/[^\n]*/.exec(code.slice(lane.end))?.[0].length ?? 0;
  return { from: lane.end + comment, to: lane.end + comment, insert: `\n${indent}  ${mask}` };
}

/** The edits that give the song these sections; `row` says in which bars a part plays, or null to leave it. */
function write(code: string, song: Song, sections: Span[], row: (lane: Lane, index: number) => boolean[] | null): Change[] {
  const changes = song.lanes.map((lane, i) => {
    const bars = row(lane, i);
    return bars && maskChange(code, lane, bars);
  });
  return [songLineChange(code, sections), ...changes].filter((c) => c !== null).sort((a, b) => a.from - b.from);
}

/** Whether cells can be switched: there are sections, and they start and end on whole bars. */
export const hasCells = (song: Song) => song.form === 'song' && !song.drifts && song.sections.every((s) => Number.isInteger(s.from) && Number.isInteger(s.to));

const barsOf = (s: Section) => Array.from({ length: Math.max(1, Math.ceil(s.to) - Math.floor(s.from)) }, (_, i) => Math.floor(s.from) + i);

/** How much of a section a part plays in, and whether its own mask decides that. */
export function cellOf(lane: Lane, section: Section): { on: 'all' | 'some' | 'none'; editable: boolean } {
  const bars = barsOf(section);
  const on = bars.filter((b) => isOnAt(lane, b)).length;
  return {
    on: on === bars.length ? 'all' : on ? 'some' : 'none',
    editable: lane.end !== null && bars.some((b) => isOnAt(lane, b, true)),
  };
}

/** Switch a part on or off in one section. */
export function toggleCell(code: string, song: Song, lane: number, section: number): Change[] {
  const { from, to } = song.sections[section];
  // On, if there is a bar that only the part's own mask keeps silent.
  const on = barsOf(song.sections[section]).some((b) => isOnAt(song.lanes[lane], b, true) && !isOnAt(song.lanes[lane], b));
  return write(code, song, spans(song), (l, i) => (i === lane ? maskBars(l, song.bars).fill(on, from, to) : null));
}

/** The length a section gets when it is halved or doubled, or null when that is not possible. */
export function newLength(song: Song, section: number, by: 0.5 | 2): number | null {
  const { from, to } = song.sections[section];
  const bars = Math.round((to - from) * by);
  if (!song.flexible || !hasCells(song) || bars === to - from || bars > MAX_SECTION || song.bars - (to - from) + bars > MAX_SONG) return null;
  return bars || null;
}

/** Give a section another length. The ones after it move along. */
export function resizeSection(code: string, song: Song, section: number, bars: number): Change[] {
  const { from, to } = song.sections[section];
  const sections = spans(song);
  sections[section].bars = bars;
  return write(code, song, sections, (lane) => {
    const row = maskBars(lane, song.bars);
    const own = row.slice(from, to);
    return [...row.slice(0, from), ...Array.from({ length: bars }, (_, i) => own[i % own.length]), ...row.slice(to)];
  });
}

/** Lay parts out in sections: `plays` says which part is on in which section, or bar if it differs within one. */
export function layOut(code: string, song: Song, sections: Span[], plays: (lane: Lane, section: number, index: number, bar: number) => boolean): Change[] {
  return write(code, song, sections, (lane, index) => {
    let bar = 0;
    return sections.flatMap((s, i) => Array.from({ length: s.bars }, () => plays(lane, i, index, bar++)));
  });
}

/** Whether a form plays a part in each section, going by what kind of part it is. */
export function useForm(code: string, form: Form): (lane: Lane, section: number) => boolean {
  const clean = withoutComments(code);
  return (lane, section) => form.sections[section].roles.includes(roleOf(lane.guessed ? undefined : lane.name, clean.slice(...lane.src)));
}

/** Lay a song out in one of the common forms. Null when the code has no parts to switch. */
export function applyForm(code: string, form: Form): Change[] | null {
  const song = readSong(code);
  return song && canLayOut(song) ? layOut(code, song, form.sections, useForm(code, form)) : null;
}

/** One part alone has nothing to take turns with, and sections written another way are the code's own business. */
export const canLayOut = (song: Song) => song.flexible && song.lanes.filter((l) => l.end !== null).length > 1;
