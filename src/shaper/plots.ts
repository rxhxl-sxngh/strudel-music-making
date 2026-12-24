import type { Param, Sound } from './chain';
import { cutoffAt, echoOf, filterOf, levelAt, responseAt, roomOf, roughen, volumeOf, type Source } from './sound';

/*
 * The pictures of a sound. Each one is worked out from the settings alone and
 * says where its handles are and what dragging them means.
 */

export type Values = Partial<Record<Param, number>>;

export interface Handle {
  id: string;
  /** What it is, for the tooltip. */
  title: string;
  x: number;
  y: number;
  /** Which way it moves. */
  axis: 'x' | 'y' | 'both';
  /** The settings for the handle at this place. `dx` and `dy` tell how far it has been dragged. */
  drag(x: number, y: number, dx: number, dy: number): Values;
}

export interface Picture {
  /** SVG markup, drawn under the handles. */
  shapes: string;
  handles: Handle[];
  /** Where the marker of a sounding note is, `t` seconds into it. */
  now?(t: number): { x: number; y: number } | null;
}

export interface Scene {
  sound: Sound;
  source: Source;
  cps: number;
  /** Seconds a note is held. */
  held: number;
  w: number;
  h: number;
  /** Seconds across. Kept while dragging, so the ground doesn't move under the handle. */
  span?: number;
}

const PAD = { l: 40, r: 14, t: 12, b: 20 };
const n = (v: number) => v.toFixed(1);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const line = (x1: number, y1: number, x2: number, y2: number, cls: string) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" class="${cls}"/>`;
const text = (x: number, y: number, t: string, cls = '', anchor = 'start') => `<text x="${n(x)}" y="${n(y)}" class="${cls}" text-anchor="${anchor}">${t}</text>`;
const path = (points: [number, number][], cls: string) => `<path d="M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}" class="${cls}"/>`;
const area = (points: [number, number][], floor: number, cls: string) => path([[points[0][0], floor], ...points, [points[points.length - 1][0], floor]], cls);

/** Whole numbers of dots: enough for a smooth curve at any width. */
const samples = (from: number, to: number, step = 2) => {
  const count = Math.max(2, Math.ceil((to - from) / step));
  return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
};

const SPANS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
const spanFor = (seconds: number) => SPANS.find((s) => s >= seconds * 1.08) ?? 32;

/** Seconds across the picture of the volume, and of the filter moving. */
export function timeSpan(s: Scene): number {
  const v = volumeOf(s.sound, s.source);
  return spanFor(Math.max(v.attack + v.decay, s.held + v.release));
}
export const filterSpan = (s: Scene) => {
  const { envelope: e } = filterOf(s.sound);
  return spanFor(Math.max(e.attack + e.decay, s.held));
};
export const echoSpan = (s: Scene) => {
  const e = echoOf(s.sound, s.cps);
  const heard = e.feedback > 0 ? Math.ceil(Math.log(0.08) / Math.log(e.feedback)) : 1;
  return spanFor(e.time * clamp(heard, 2, 8));
};
export const roomSpan = (s: Scene) => spanFor(Math.max(1.8, roomOf(s.sound).seconds));

const seconds = (v: number) => `${Number(v.toFixed(3))} s`;

function timeAxis(s: Scene, span: number): { x: (t: number) => number; t: (x: number) => number; marks: string } {
  const width = s.w - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + (t / span) * width;
  let marks = '';
  for (let i = 0; i <= 4; i++) {
    const at = (span * i) / 4;
    marks += line(x(at), PAD.t, x(at), s.h - PAD.b, 'shp-grid') + text(x(at), s.h - 6, i ? seconds(at) : '0', '', i === 4 ? 'end' : 'middle');
  }
  return { x, t: (px) => ((px - PAD.l) / width) * span, marks };
}

/** Handles that would lie on top of each other sit side by side. */
function spread(handles: Handle[], w: number): Handle[] {
  handles.forEach((h, i) => {
    for (const other of handles.slice(0, i)) if (Math.hypot(h.x - other.x, h.y - other.y) < 20) h.x = other.x + 24 < w ? other.x + 24 : other.x - 24;
  });
  return handles;
}

/** A small move across that wasn't meant shouldn't write a second setting. */
const MEANT = 8;

export function volumePicture(s: Scene): Picture {
  const e = volumeOf(s.sound, s.source);
  const span = s.span ?? timeSpan(s);
  const { x, t, marks } = timeAxis(s, span);
  const floor = s.h - PAD.b;
  const y = (v: number) => floor - v * (floor - PAD.t);
  const v = (py: number) => clamp((floor - py) / (floor - PAD.t), 0, 1);
  const { held } = s;
  const curve = samples(x(0), x(Math.min(span, held + e.release))).map((px): [number, number] => [px, y(levelAt(e, held, t(px)))]);
  // Past the end of a short note, the way the envelope would have gone on.
  const whole: [number, number][] = [[x(0), y(0)], [x(e.attack), y(1)], [x(e.attack + e.decay), y(e.sustain)], [x(Math.max(held, e.attack + e.decay)), y(e.sustain)]];
  const ownEnd = s.source === 'sample' && !s.sound.clipped && !s.sound.settings.release;
  const ends = ownEnd ? 'the recording ends' : 'the note ends';
  const right = x(held) > s.w * 0.7;
  return {
    shapes:
      marks +
      text(PAD.l - 5, y(1) + 4, 'loud', '', 'end') +
      text(PAD.l - 5, y(0), '0', '', 'end') +
      path(whole, 'shp-ghost') +
      area(curve, floor, 'shp-area') +
      path(curve, 'shp-line') +
      line(x(held), PAD.t, x(held), floor, 'shp-mark') +
      text(x(held) + (right ? -5 : 5), PAD.t + 9, ends, 'shp-label', right ? 'end' : 'start'),
    handles: spread(
      [
        { id: 'attack', title: 'attack: seconds to fade in', x: x(e.attack), y: y(1), axis: 'x', drag: (px) => ({ attack: Math.max(0, t(px)) }) },
        {
          id: 'decay',
          title: 'decay and sustain: seconds to fall, and the level it falls to',
          x: x(e.attack + e.decay),
          y: y(e.sustain),
          axis: 'both',
          drag: (px, py, dx, dy) => ({
            ...(Math.abs(dx) > MEANT || s.sound.settings.decay ? { decay: Math.max(0, t(px) - e.attack) } : {}),
            ...(Math.abs(dy) > MEANT || s.sound.settings.sustain ? { sustain: v(py) } : {}),
          }),
        },
        { id: 'release', title: 'release: seconds to fade out after the note', x: x(held + e.release), y: y(0), axis: 'x', drag: (px) => ({ release: Math.max(0, t(px) - held) }) },
      ],
      s.w,
    ),
    now: (at) => (at > held + e.release || at > span ? null : { x: x(at), y: y(levelAt(e, held, at)) }),
  };
}

const LOW = 20;
const HIGH = 20000;
const OCTAVES = Math.log2(HIGH / LOW);

export function filterPicture(s: Scene): Picture {
  const f = filterOf(s.sound);
  const width = s.w - PAD.l - PAD.r;
  const x = (hz: number) => PAD.l + (Math.log2(clamp(hz, LOW, HIGH) / LOW) / OCTAVES) * width;
  const hz = (px: number) => clamp(LOW * 2 ** (((px - PAD.l) / width) * OCTAVES), LOW, HIGH);
  const floor = s.h - PAD.b;
  const [bottom, top] = [-36, 32];
  const y = (db: number) => floor - ((clamp(db, bottom, top) - bottom) / (top - bottom)) * (floor - PAD.t);
  const db = (py: number) => bottom + ((floor - py) / (floor - PAD.t)) * (top - bottom);
  const curve = samples(x(LOW), x(HIGH)).map((px): [number, number] => [px, y(responseAt(f, hz(px)))]);
  const set = s.sound.settings.lpf;
  let shapes = '';
  for (const [at, label] of [[100, '100'], [1000, '1k'], [10000, '10k Hz']] as const) shapes += line(x(at), PAD.t, x(at), floor, 'shp-grid') + text(x(at), s.h - 6, label, '', 'middle');
  shapes += text(PAD.l, PAD.t + 9, 'bass', 'shp-label') + text(s.w - PAD.r, PAD.t + 9, 'sparkle', 'shp-label', 'end') + line(PAD.l, y(0), s.w - PAD.r, y(0), 'shp-grid');
  if (set && set.min < set.max) shapes += `<rect x="${n(x(set.min))}" y="${PAD.t}" width="${n(x(set.max) - x(set.min))}" height="${n(floor - PAD.t)}" class="shp-range"/>`;
  shapes += area(curve, floor, 'shp-area') + path(curve, 'shp-line');
  if (f.lpf === undefined) shapes += text(x(HIGH) - 14, floor - 8, '← drag to cut highs', 'shp-label', 'end');
  if (f.hpf === undefined) shapes += text(x(LOW) + 14, floor - 8, 'cut lows →', 'shp-label');
  const resonance = (px: number, py: number, dy: number, freq: Param, q: Param): Values => ({
    [freq]: hz(px),
    ...(Math.abs(dy) > MEANT || s.sound.settings[q] ? { [q]: clamp(db(py) / f.passes, 0, 30) } : {}),
  });
  return {
    shapes,
    handles: spread(
      [
        {
          id: 'lpf',
          title: 'low-pass filter: drag left to cut the highs, up to make the edge whistle',
          x: x(f.lpf ?? HIGH),
          y: y(f.lpf === undefined ? 0 : f.lpq * f.passes),
          axis: 'both',
          drag: (px, py, _, dy) => resonance(px, py, dy, 'lpf', 'lpq'),
        },
        {
          id: 'hpf',
          title: 'high-pass filter: drag right to cut the lows',
          x: x(f.hpf ?? LOW),
          y: y(f.hpf === undefined ? 0 : f.hpq * f.passes),
          axis: 'both',
          drag: (px, py, _, dy) => resonance(px, py, dy, 'hpf', 'hpq'),
        },
      ],
      s.w,
    ),
    now: (at) => {
      if (f.lpf === undefined || at > s.held) return null;
      const freq = cutoffAt(f, s.held, at);
      return { x: x(freq), y: y(responseAt(f, freq, freq)) };
    },
  };
}

/** The low-pass frequency as a value over time. */
export function sweepPicture(s: Scene): Picture {
  const f = filterOf(s.sound);
  const e = f.envelope;
  const base = f.lpf!;
  const span = s.span ?? filterSpan(s);
  const { x, t, marks } = timeAxis(s, span);
  const floor = s.h - PAD.b;
  const y = (freq: number) => floor - (Math.log2(clamp(freq, LOW, HIGH) / LOW) / OCTAVES) * (floor - PAD.t);
  const freq = (py: number) => LOW * 2 ** (((floor - py) / (floor - PAD.t)) * OCTAVES);
  const curve = samples(x(0), x(Math.min(span, s.held))).map((px): [number, number] => [px, y(cutoffAt(f, s.held, t(px)))]);
  const open = Math.min(HIGH, base * 2 ** f.octaves);
  const handles: Handle[] = [];
  if (f.octaves >= 0) {
    handles.push({
      id: 'lpenv',
      title: 'filter envelope: drag up to open the filter on every hit',
      x: x(f.octaves ? e.attack : 0),
      y: y(open),
      axis: 'both',
      drag: (px, py, dx) => ({
        lpenv: clamp(Math.log2(freq(py) / base), 0, 8),
        ...(Math.abs(dx) > MEANT || s.sound.settings.lpattack ? { lpattack: Math.max(0, t(px)) } : {}),
      }),
    });
  }
  if (f.octaves > 0) {
    handles.push({
      id: 'lpdecay',
      title: 'how fast it closes again, and how far',
      x: x(e.attack + e.decay),
      y: y(base + e.sustain * (open - base)),
      axis: 'both',
      drag: (px, py, _, dy) => ({
        lpdecay: Math.max(0, t(px) - e.attack),
        ...(Math.abs(dy) > MEANT || s.sound.settings.lpsustain ? { lpsustain: clamp((freq(py) - base) / (open - base), 0, 1) } : {}),
      }),
    });
  }
  return {
    shapes:
      marks +
      text(PAD.l - 5, PAD.t + 6, '20k', '', 'end') +
      text(PAD.l - 5, y(1000) + 4, '1k', '', 'end') +
      line(PAD.l, y(base), s.w - PAD.r, y(base), 'shp-ghost') +
      text(s.w - PAD.r, y(base) + 13, 'lpf', 'shp-label', 'end') +
      area(curve, floor, 'shp-area') +
      path(curve, 'shp-line') +
      (f.octaves ? '' : text(x(0) + 14, PAD.t + 9, '↑ drag up to open the filter on every hit', 'shp-label')),
    handles: spread(handles, s.w),
    now: (at) => (at > s.held || at > span ? null : { x: x(at), y: y(cutoffAt(f, s.held, at)) }),
  };
}

export function gritPicture(s: Scene): Picture {
  const mid = s.h / 2;
  const tall = s.h / 2 - 10;
  const across = samples(PAD.t, s.w - PAD.t, 1);
  const wave = (px: number) => 0.8 * Math.sin(((px - PAD.t) / (s.w - 2 * PAD.t)) * 4 * Math.PI);
  return {
    shapes:
      line(PAD.t, mid, s.w - PAD.t, mid, 'shp-grid') +
      path(across.map((px) => [px, mid - wave(px) * tall]), 'shp-ghost') +
      path(across.map((px) => [px, mid - clamp(roughen(s.sound, wave(px)), -1, 1) * tall]), 'shp-line') +
      (['crush', 'shape', 'distort'].some((p) => s.sound.settings[p as Param]) ? text(s.w - PAD.t, s.h - 5, 'dashed: the wave going in', 'shp-label', 'end') : ''),
    handles: [],
  };
}

export function panPicture(s: Scene): Picture {
  const pan = s.sound.settings.pan?.value ?? 0.5;
  const [from, to] = [50, s.w - 50];
  const y = s.h / 2;
  const x = from + clamp(pan, 0, 1) * (to - from);
  return {
    shapes: line(from, y, to, y, 'shp-rail') + line(s.w / 2, y - 8, s.w / 2, y + 8, 'shp-rail') + text(from - 14, y + 4, 'left', '', 'end') + text(to + 14, y + 4, 'right'),
    handles: [{ id: 'pan', title: 'left or right', x, y, axis: 'x', drag: (px) => ({ pan: clamp((px - from) / (to - from), 0, 1) }) }],
  };
}

export function echoPicture(s: Scene): Picture {
  const e = echoOf(s.sound, s.cps);
  const span = s.span ?? echoSpan(s);
  const { x, t, marks } = timeAxis(s, span);
  const floor = s.h - PAD.b;
  const y = (v: number) => floor - clamp(v, 0, 1) * (floor - PAD.t);
  const v = (py: number) => clamp((floor - py) / (floor - PAD.t), 0, 1);
  const bar = (at: number, level: number, cls: string) => `<rect x="${n(x(at) - 4)}" y="${n(y(level))}" width="8" height="${n(floor - y(level))}" rx="2" class="${cls}"/>`;
  let shapes = marks;
  if (e.sync !== undefined) {
    // Ticks where the beats of the song are, which echoes snap to.
    for (let i = 1; i / 16 / s.cps < span; i++) shapes += line(x(i / 16 / s.cps), floor, x(i / 16 / s.cps), floor - (i % 4 ? 4 : 10), 'shp-beat');
  }
  shapes += bar(0, 1, 'shp-dry') + text(x(0) + 8, PAD.t + 9, 'the sound', 'shp-label');
  let level = e.level;
  for (let k = 1; k <= 60 && k * e.time <= span && level > 0.004; k++, level *= e.feedback) shapes += bar(k * e.time, level, 'shp-bar');
  if (!e.level) shapes += text(x(e.time) + 14, floor - 10, '↑ drag up to add an echo', 'shp-label');
  const handles: Handle[] = [
    {
      id: 'delay',
      title: 'first echo: how loud, and how much later',
      x: x(e.time),
      y: y(e.level),
      axis: 'both',
      drag: (px, py, dx) => {
        const later = Math.max(0.01, t(px));
        const spacing: Values = e.sync === undefined ? { delaytime: later } : { delaysync: later * s.cps };
        return { delay: v(py), ...(Math.abs(dx) > MEANT || s.sound.settings.delaytime || s.sound.settings.delaysync ? spacing : {}) };
      },
    },
  ];
  if (e.level > 0) handles.push({ id: 'delayfeedback', title: 'second echo: how much of each echo is left in the next', x: x(2 * e.time), y: y(e.level * e.feedback), axis: 'y', drag: (_, py) => ({ delayfeedback: v(py) / e.level }) });
  return { shapes, handles, now: (at) => (at > span ? null : { x: x(at), y: floor }) };
}

export function roomPicture(s: Scene): Picture {
  const r = roomOf(s.sound);
  const span = s.span ?? roomSpan(s);
  const { x, t, marks } = timeAxis(s, span);
  const floor = s.h - PAD.b;
  const top = Math.max(1, r.level);
  const y = (v: number) => floor - (v / top) * (floor - PAD.t);
  const at = PAD.l + 34;
  // Equal steps in loudness for the ear: a straight line down to where it can't be heard.
  const tail: [number, number][] = [[x(0), y(r.level)], [x(r.seconds), y(0)]];
  return {
    shapes:
      marks +
      (r.level > 0 ? area(tail, floor, 'shp-area') + path(tail, 'shp-line') : '') +
      `<rect x="${n(x(0) - 4)}" y="${n(y(1))}" width="8" height="${n(floor - y(1))}" rx="2" class="shp-dry"/>` +
      text(x(0) + 8, y(1) + 9, 'the sound', 'shp-label') +
      (r.level ? '' : text(at + 14, floor - 10, '↑ drag up to add a room', 'shp-label')),
    handles: [
      { id: 'room', title: 'how much of the room you hear', x: at, y: y(r.level * Math.max(0, 1 - t(at) / r.seconds)), axis: 'y', drag: (_, py) => ({ room: clamp(((floor - py) / (floor - PAD.t)) * top / Math.max(0.2, 1 - t(at) / r.seconds), 0, 1) }) },
      ...(r.level > 0 ? [{ id: 'roomsize', title: 'how long the room rings', x: x(r.seconds), y: y(0), axis: 'x' as const, drag: (px: number) => ({ roomsize: Math.max(0.5, t(px)) }) }] : []),
    ],
    now: (time) => (time > span ? null : { x: x(time), y: floor }),
  };
}
