import { roleFromName, roleLabels, type Role } from '../arrange/model.ts';
import { tempoOf } from '../chords/insert.ts';
import { examples } from '../examples.ts';
import { withoutComments } from '../key/songKey.ts';
import { parseLayers } from '../layers/parseLayers.ts';
import { quests } from '../quests/quests.ts';
import { miniSteps, readSong, type Song } from '../songmap/model.ts';
import { starters } from '../starters/starters.ts';

/*
 * What the guide knows about a song. It is all read from the code, without
 * running it, so it holds before the first Play and changes as you type.
 */

/** Where a part that nobody has changed yet came from. */
export type Origin = 'quests' | 'starter' | 'example';

export interface Part {
  name: string;
  /** What it is called in the code. `$` and stack() parts have no name of their own. */
  label?: string;
  role: Role;
  /** Offsets of the part's expression, without the comments that follow it. */
  start: number;
  end: number;
  /** The expression with comments blanked out, so offsets still hold. */
  text: string;
  /** Still plays exactly what the app put there. */
  origin: Origin | null;
}

export interface Reading {
  code: string;
  /** How the parts are written; only labelled ones can be laid out in Arrange. */
  kind: 'labels' | 'stack' | 'none';
  /** The parts that play; ones muted in the code are left out. */
  parts: Part[];
  /** Null when there is nothing in the code that could play. */
  song: Song | null;
  /** How long the song runs before it repeats. */
  seconds: number;
}

/** Strudel's own tempo, for code that doesn't set one. */
const DEFAULT_CPS = 0.5;

/** A mask on a line of its own at the end of a part, the way Arrange and the last quest write it. */
export const LAST_MASK = /\n?[ \t]*\.mask\("<[01](?:!\d+)?(?: [01](?:!\d+)?)*>"\)\s*$/;

/** Plain numbers that set how a part sounds, not what it plays. */
const SOUND_NUMBERS = /\.(?:attack|att|decay|dec|sustain|sus|release|rel|gain|lpf|cutoff|hpf|hcutoff|lpq|resonance|hpq|lpenv|lpattack|lpdecay|lpsustain|lprelease|crush|shape|distort|distortvol|pan|delay|delaysync|delaytime|delayfeedback|room|roomsize|orbit)\([-\d.\/\s]*\)/g;

/** The same notes and hits give the same text here, however they are laid out, shaped, and whichever bars they play in. */
const fingerprint = (text: string) => withoutComments(text).trimEnd().replace(/;$/, '').replace(LAST_MASK, '').replace(SOUND_NUMBERS, '').replace(/\s+/g, '');

let shipped: Map<string, Set<Origin>> | undefined;
/** Everywhere this part could come from: a plain beat is in more than one of the app's songs. */
function originsOf(text: string): Set<Origin> {
  if (!shipped) {
    const all = (shipped = new Map<string, Set<Origin>>());
    const add = (code: string, origin: Origin) => void all.set(fingerprint(code), (all.get(fingerprint(code)) ?? new Set()).add(origin));
    for (const ex of examples) for (const l of parseLayers(ex.code).layers) add(l.text, 'example');
    for (const s of starters) for (const l of s.layers) add(l.code, 'starter');
    for (const q of quests) for (const body of Object.values(q.solution)) add(body, 'quests');
  }
  return shipped.get(fingerprint(text)) ?? new Set();
}

const PITCHED = /(?<![\w$])(?:note|chord|freq)\(|\.scale\(|\.voicings?\(/;
const LOW_NOTE = /(?<![\w#])[a-g][b#]?[12](?!\w)/i;
/** Several notes in one step, such as [0,2,4]. */
const STACKED = /\[\s*-?\w+[#b]?\s*(?:,\s*-?\w+[#b]?\s*){2,}\]/;

function roleOf(label: string | undefined, text: string): Role {
  const named = label && roleFromName(label);
  if (named) return named;
  if (!PITCHED.test(text)) return 'drums';
  if (/(?<![\w$])chord\(|\.voicings?\(/.test(text) || STACKED.test(text)) return 'chords';
  const notes = /(?<![\w$])note\(\s*["'`]([^"'`]*)/.exec(text)?.[1];
  const scale = /\.scale\(\s*["'`][A-Ga-g][b#]?([12]):/.test(text);
  return scale || (notes && LOW_NOTE.test(notes)) || /\.s(?:ound)?\(\s*["'`][^"'`]*bass/.test(text) ? 'bass' : 'lead';
}

/** Null while the code doesn't parse, e.g. halfway through typing. */
export function readCode(code: string): Reading | null {
  const clean = withoutComments(code);
  if (!clean.trim()) return { code, kind: 'none', parts: [], song: null, seconds: 0 };
  const song = readSong(code);
  const { kind, layers } = parseLayers(code);
  if (!song) return null;

  const spans = layers.length
    ? layers.filter((l) => !l.mutedInCode).map((l) => ({ name: l.name, label: l.label, guessed: l.nameGuessed, start: l.start, end: l.end }))
    : [{ name: '', label: undefined, guessed: true, start: song.lanes[0].src[0], end: song.lanes[0].src[1] }];
  const parts = spans.flatMap(({ name, label, guessed, start, end }): Part[] => {
    const text = clean.slice(start, end).trimEnd().replace(/;$/, '');
    // setcpm(...) and friends set things up; on their own they aren't music.
    if (!text || (kind === 'none' && /^(?:await\s+)?(?:setcp[ms]|samples|hush|register)\b/.test(text))) return [];
    const own = label && !/^[_S]?\$_?$/.test(label) ? label : undefined;
    const role = roleOf(own, text);
    return [{ name: guessed ? roleLabels[role] : name, label: own, role, start, end: start + text.length, text, origin: null }];
  });
  const origins = parts.map((p) => originsOf(p.text));
  // The song most parts could come from is the one they do come from.
  const likely = (['quests', 'starter', 'example'] as const).map((o) => [o, origins.filter((s) => s.has(o)).length] as const).sort((a, b) => b[1] - a[1]).map(([o]) => o);
  parts.forEach((p, i) => (p.origin = likely.find((o) => origins[i].has(o)) ?? null));
  const cps = tempoOf(code) ?? DEFAULT_CPS;
  return { code, kind, parts, song: parts.length ? song : null, seconds: parts.length ? song.bars / cps : 0 };
}

// ---- questions about a part

const strings = (part: Part) => [...part.text.matchAll(/(\.mask\(\s*)?(["`])([^"`]*)\2/g)].filter((m) => !m[1]).map((m) => m[3]);

/** Whether a rhythm part ever does something different from one bar to the next. */
export function varies(part: Part): boolean {
  return (
    /\.(?:lastOf|firstOf|every|when|whenmod|chunk\w*|iter\w*|sometimes\w*|often|rarely|almost\w+|someCycles\w*|degrade\w*|within|ribbon)\(/.test(part.text) ||
    strings(part).some((s) => /[<?|{]/.test(s))
  );
}

/** Whether a part changes what it plays after eight bars or more. */
export function developsLater(part: Part): boolean {
  return strings(part).some((s) => {
    if (!s.includes('<')) return false;
    const steps = miniSteps(s);
    return !!steps && steps.bars >= 8 && new Set(steps.steps.map((x) => x.text)).size > 1;
  });
}

/** Whether some control is a function of time instead of a constant. */
export const moves = (part: Part) => /(?<![\w$.])(?:sine|cosine|saw|isaw|tri|itri|square|perlin|rand)2?\s*\.\s*(?:range|slow|fast|segment|mul|add)/.test(part.text);

export const time = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
