import { PianoRollRenderer } from './pianoroll';
import { nameSound, shortName, trackColor, type Track } from './layers';
import { midiToName, valueToMidi } from './pianoroll/pitch';
import { ensureMaster } from './audio/output';
import { createScope } from './scope';
import { HitList, type Emphasis, type LinkHap } from './codelink';

export type VisualMode = 'tracks' | 'orbit' | 'pianoroll' | 'scope' | 'off';

export const visualModes: { id: VisualMode; label: string }[] = [
  { id: 'tracks', label: 'Tracks' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'pianoroll', label: 'Piano roll' },
  { id: 'scope', label: 'Oscilloscope' },
  { id: 'off', label: 'Off' },
];

const begin = (hap: Hap) => (hap.whole ?? hap.part).begin.valueOf();
const end = (hap: Hap) => (hap.whole ?? hap.part).end.valueOf();

/** The name of a hap's sound, or "note" for unnamed synth notes. */
export function trackName(hap: Hap): string {
  const v = hap.value;
  if (v && typeof v === 'object') {
    const s = v.s ?? v.sound;
    if (s !== undefined) return String(v.bank ? `${v.bank}_${s}` : s);
    if (v.note !== undefined || v.n !== undefined || v.freq !== undefined) return 'note';
  }
  return typeof v === 'object' ? 'value' : String(v);
}

function hashHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return (h * 137.508) % 360;
}

const hashColor = (name: string, lightness = 62) => `hsl(${hashHue(name).toFixed(0)} 85% ${lightness}%)`;

let harmonyColor: ((hap: Hap, lightness: number) => string | null) | null = null;

/** Lets harmony colours override the colour of pitched notes while they are switched on. */
export function connectHarmony(colorOf: (hap: Hap, lightness: number) => string | null) {
  harmonyColor = colorOf;
}

let trackOf: (hap: Hap) => Track | null = () => null;

/** Lets the visuals ask which layer of the code an event belongs to; null when the code has no layers. */
export function connectTracks(find: (hap: Hap) => Track | null) {
  trackOf = find;
}

/** Colour by sound alone, for events that aren't part of the song (or of any layer). */
export function soundColor(hap: Hap, lightness = 62): string {
  const c = hap.value?.color;
  if (typeof c === 'string') return c;
  return hashColor(trackName(hap), lightness);
}

/** Colour for a hap by where it comes from: an explicit .color(), then its layer's colour. */
export function layerColor(hap: Hap, lightness = 62, track = trackOf(hap)): string {
  if (!track || typeof hap.value?.color === 'string') return soundColor(hap, lightness);
  return trackColor(track, lightness, isPitched(hap) ? undefined : trackName(hap));
}

/** Colour for a hap: harmony colours while they are on, otherwise its layer's. */
export function hapColor(hap: Hap, lightness = 62, track = trackOf(hap)): string {
  return harmonyColor?.(hap, lightness) ?? layerColor(hap, lightness, track);
}

const isPitched = (hap: Hap) => valueToMidi(hap.value) !== null;

/** What to call an event in words, e.g. "bass · sawtooth" or "bd". */
export const soundLabel = (hap: Hap) => nameSound(trackOf(hap), trackName(hap));

/**
 * Where an event is drawn. Every layer has a lane; the unpitched sounds in it
 * get a row each, and everything with a pitch shares one.
 */
export interface Place {
  /** Same for all events of a layer, also across edits. */
  lane: string;
  /** Same for all events on one row. */
  row: string;
  track: Track | null;
}

const places = new WeakMap<Hap, Place>();

export function placeOf(hap: Hap): Place {
  let place = places.get(hap);
  if (!place) {
    const track = trackOf(hap);
    const sound = trackName(hap);
    const lane = track ? `layer ${track.id}` : sound;
    place = { lane, row: track && !isPitched(hap) ? `${lane}|${sound}` : lane, track };
    places.set(hap, place);
  }
  return place;
}

interface Lane {
  id: string;
  track: Track | null;
  rows: { id: string; sound: string }[];
}

/** The lanes on the stage. Keeps them stable between frames so they don't jump around. */
class Lanes {
  private lanes: Lane[] = [];
  private seen = new Set<string>();
  /** Rows in the order the code plays them, so they stay put when code is re-run mid-loop. */
  private rank: string[] = [];

  /** Makes room for any events that don't have a row yet. */
  fit(haps: Hap[]): Lane[] {
    for (const hap of haps) {
      const { lane: id, row, track } = placeOf(hap);
      if (this.seen.has(row)) continue;
      this.seen.add(row);
      let lane = this.lanes.find((l) => l.id === id);
      if (!lane) this.lanes.push((lane = { id, track, rows: [] }));
      lane.rows.push({ id: row, sound: trackName(hap) });
      const place = (id: string) => (this.rank.includes(id) ? this.rank.indexOf(id) : this.rank.length);
      lane.rows.sort((a, b) => place(a.id) - place(b.id));
      this.lanes.sort((a, b) => (a.track && b.track && a.track.order !== b.track.order ? a.track.order - b.track.order : place(a.rows[0].id) - place(b.rows[0].id)));
    }
    return this.lanes;
  }
  reset(rank = this.rank) {
    this.rank = rank;
    this.lanes = [];
    this.seen.clear();
  }
}

const lanes = new Lanes();

// ---- code-to-sound linking: where each event was drawn, and which ones to spotlight

/** Where every event was drawn this frame, so the pointer can find the code behind it. */
export const stageHits = new HitList();

interface StageLink {
  emphasis(hap: LinkHap): Emphasis;
  focusAge(): number;
}
let stageLink: StageLink | null = null;

/** Lets the painters ask which events to spotlight (clicked code, hovered note). */
export function connectStageLink(link: StageLink) {
  stageLink = link;
}

const emphasisOf = (hap: Hap): Emphasis => stageLink?.emphasis(hap as unknown as LinkHap) ?? null;
const DIM = 0.14;

/** Outline a spotlighted event; it flares for a moment when the spotlight changes. */
function spotlight(ctx: CanvasRenderingContext2D, dpr: number, stroke: () => void) {
  const flare = Math.max(0, 1 - (stageLink?.focusAge() ?? 9) / 0.8);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#fff';
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = (6 + 22 * flare) * dpr;
  ctx.lineWidth = (1.5 + 2 * flare) * dpr;
  stroke();
  ctx.restore();
}

/** Forget the track layout, e.g. after new code is evaluated. `haps` are the new code's first events. */
export function resetVisualState(haps?: Hap[]) {
  lanes.reset(haps && [...new Set(haps.map((h) => placeOf(h).row))]);
  roll.reset();
}

function background(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
}

/** Width of the label column of the last drawn view in CSS pixels, so overlays can stay clear of it. */
export const labelColumn = { width: 0 };

const LABEL_FONT = 'ui-monospace, monospace';

/** A sound's name, without its drum machine where there's no room for both: that part is the same for every drum. */
function clipSound(ctx: CanvasRenderingContext2D, name: string, max: number): string {
  return clipText(ctx, ctx.measureText(name).width > max ? name.slice(name.lastIndexOf('_') + 1) : name, max);
}

function clipText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  while (text.length > 1 && ctx.measureText(`${text}…`).width > max) text = text.slice(0, -1);
  return `${text}…`;
}

/** What a lane is called. A name guessed from several sounds adds nothing to the rows' own labels. */
function laneTitle({ track, rows }: Lane): string {
  if (!track) return rows[0].sound;
  if (rows.length === 1) return track.name;
  const short = shortName(track);
  return track.nameGuessed && short === track.name ? '' : short;
}

/**
 * Tracks: one horizontal lane per layer, scrolling right to left past a
 * fixed playhead, with a row for each drum in it. Hits light up as they play.
 */
function drawTracks(ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number]) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  const [lookbehind, lookahead] = [Math.abs(drawTime[0]), drawTime[1]];
  const span = lookbehind + lookahead;
  const playheadX = (lookbehind / span) * w;
  const toX = (t: number) => playheadX + ((t - time) / span) * w;

  // A row of drums needs less height than a lane of its own.
  const weight = (lane: Lane) => (lane.rows.length === 1 ? 1 : lane.rows.length * 0.65);
  const shown = lanes.fit(haps);
  const pad = 6 * dpr;
  const gap = 3 * dpr;
  const total = shown.reduce((sum, lane) => sum + weight(lane), 0) || 1;
  const unit = Math.min((h - pad * 2) / total, 90 * dpr);
  const top = (h - unit * total) / 2;
  const bottom = top + unit * total;
  const rowAt = new Map<string, { y: number; h: number }>();
  let at = top;
  const boxes = shown.map((lane) => {
    const box = { lane, y: at + gap / 2, h: unit * weight(lane) - gap };
    const rowH = box.h / lane.rows.length;
    lane.rows.forEach((row, i) => rowAt.set(row.id, { y: box.y + i * rowH, h: rowH }));
    at += unit * weight(lane);
    return box;
  });

  // cycle grid
  ctx.lineWidth = 1 * dpr;
  for (let c = Math.ceil(time - lookbehind); c <= time + lookahead; c++) {
    const x = toX(c);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    for (let q = 1; q < 4; q++) {
      const xq = toX(c + q / 4);
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.moveTo(xq, top);
      ctx.lineTo(xq, bottom);
      ctx.stroke();
    }
  }

  // lane backgrounds
  for (const box of boxes) {
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(0, box.y, w, box.h);
  }

  // haps
  for (const hap of haps) {
    const row = rowAt.get(placeOf(hap).row)!;
    const x0 = toX(begin(hap));
    const x1 = toX(end(hap));
    const active = hap.isActive(time);
    const past = end(hap) <= time;
    const gain = Math.min(Number(hap.value?.gain ?? 1), 1.5);
    const inset = row.h * (0.14 + (1 - Math.min(gain, 1)) * 0.2);
    const y = row.y + inset;
    const bh = row.h - inset * 2;
    const em = emphasisOf(hap);
    const bw = Math.max(x1 - x0 - 2 * dpr, 2 * dpr);
    ctx.globalAlpha = (active ? 1 : past ? 0.35 : 0.7) * (em === 'dim' ? DIM : 1);
    ctx.fillStyle = hapColor(hap, active ? 72 : 58);
    if (active && em !== 'dim') {
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 18 * dpr;
    }
    ctx.beginPath();
    ctx.roundRect(x0 + dpr, y, bw, bh, 4 * dpr);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (em === 'focus') spotlight(ctx, dpr, () => ctx.stroke());
    stageHits.rect(hap as unknown as LinkHap, x0 + dpr, y, bw, bh);
  }
  ctx.globalAlpha = 1;

  // labels
  drawLaneLabels(ctx, boxes, rowAt, dpr);

  // playhead
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(playheadX, 0);
  ctx.lineTo(playheadX, h);
  ctx.stroke();
}

/** Names at the left edge, on a backing that keeps them readable over passing notes. */
function drawLaneLabels(ctx: CanvasRenderingContext2D, boxes: { lane: Lane; y: number; h: number }[], rowAt: Map<string, { y: number; h: number }>, dpr: number) {
  const left = 10 * dpr;
  const max = ctx.canvas.width * 0.2;
  let column = 0;
  ctx.textBaseline = 'middle';
  for (const { lane, y, h } of boxes) {
    ctx.font = `600 ${Math.min(12 * dpr, h)}px ${LABEL_FONT}`;
    const title = clipText(ctx, laneTitle(lane), max);
    const titleW = title ? ctx.measureText(title).width + 8 * dpr : 0;
    const rows = lane.rows.length > 1 ? lane.rows.map((row) => ({ row, ...rowAt.get(row.id)! })) : [];
    const rowFont = `${Math.min(11 * dpr, rows[0]?.h ?? 0)}px ${LABEL_FONT}`;
    ctx.save();
    ctx.font = rowFont;
    const names = rows.map(({ row, y, h }) => ({ text: clipSound(ctx, row.sound, max), y: y + h / 2 }));
    const rowsW = Math.max(0, ...names.map((n) => ctx.measureText(n.text).width + 8 * dpr));
    ctx.restore();
    const width = left + titleW + rowsW;
    column = Math.max(column, width);

    ctx.fillStyle = 'rgba(12,14,18,0.78)';
    ctx.fillRect(0, y, width, h);
    ctx.fillStyle = lane.track ? trackColor(lane.track) : hashColor(lane.id);
    ctx.fillRect(0, y, 4 * dpr, h);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    if (title) ctx.fillText(title, left, y + h / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.66)';
    ctx.font = rowFont;
    for (const n of names) ctx.fillText(n.text, left + titleW, n.y);
  }
  labelColumn.width = column / dpr;
}

/**
 * Orbit: one revolution is one cycle. Each layer gets its own ring (and each
 * drum in it one of its own, side by side), and
 * hits sit at their position in the cycle while a hand sweeps around.
 */
function drawOrbit(ctx: CanvasRenderingContext2D, time: number, haps: Hap[]) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.min(w, h) * 0.45;
  const minR = maxR * 0.25;

  const shown = lanes.fit(haps);
  const ringOf = new Map(shown.flatMap((lane) => lane.rows).map((row, i) => [row.id, i]));
  const rings = Math.max(ringOf.size, 1);
  const ringStep = (maxR - minR) / rings;
  const angle = (t: number) => (t - Math.floor(time)) * Math.PI * 2 - Math.PI / 2;

  ctx.lineWidth = 1 * dpr;
  for (let i = 0; i < rings; i++) {
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.arc(cx, cy, minR + ringStep * (i + 0.5), 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let q = 0; q < 4; q++) {
    const a = (q / 4) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * minR * 0.8, cy + Math.sin(a) * minR * 0.8);
    ctx.lineTo(cx + Math.cos(a) * maxR, cy + Math.sin(a) * maxR);
    ctx.stroke();
  }

  const cycleStart = Math.floor(time);
  for (const hap of haps) {
    const b = begin(hap);
    const e = end(hap);
    // show the current cycle, plus the tail of the last one fading out
    const age = time - b;
    if (b >= cycleStart + 1 || age > 1) continue;
    const ring = ringOf.get(placeOf(hap).row)!;
    const r = minR + ringStep * (ring + 0.5);
    const active = hap.isActive(time);
    const fade = b < cycleStart ? Math.max(0, 1 - (time - cycleStart) * 4) * 0.4 : 1;
    const future = b > time;
    const em = emphasisOf(hap);
    ctx.globalAlpha = (active ? 1 : future ? 0.3 : 0.6) * fade * (em === 'dim' ? DIM : 1);
    ctx.strokeStyle = hapColor(hap, active ? 72 : 58);
    ctx.lineCap = 'round';
    const thick = ringStep * (active ? 0.7 : 0.45);
    ctx.lineWidth = thick;
    if (active && em !== 'dim') {
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 24 * dpr;
    }
    const a0 = angle(b) + 0.02;
    const a1 = Math.max(angle(Math.min(e, b + 1)) - 0.02, a0 + 0.001);
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (em === 'focus') {
      spotlight(ctx, dpr, () => {
        ctx.beginPath();
        ctx.arc(cx, cy, r + thick / 2 + 2 * dpr, a0, a1);
        ctx.stroke();
      });
    }
    // fading tails of the last cycle aren't worth pointing at
    if (b >= cycleStart) stageHits.arc(hap as unknown as LinkHap, cx, cy, r, Math.max(thick, ringStep * 0.6), a0, a1);
  }
  ctx.globalAlpha = 1;

  drawRingLabels(ctx, shown, { cx, cy, maxR, rOf: (ring) => minR + ringStep * (ring + 0.5) }, ringStep, dpr);

  // sweeping hand
  const a = angle(time);
  const grad = ctx.createLinearGradient(cx, cy, cx + Math.cos(a) * maxR, cy + Math.sin(a) * maxR);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(255,255,255,0.85)');
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * maxR, cy + Math.sin(a) * maxR);
  ctx.stroke();

  // centre: cycle counter
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = `${Math.round(minR * 0.45)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(Math.max(cycleStart, 0)), cx, cy);
  ctx.textAlign = 'start';
}

/** Names beside the rings, each on a line that touches its ring at the top, so colour isn't the only way to tell them apart. */
function drawRingLabels(ctx: CanvasRenderingContext2D, shown: Lane[], { cx, cy, maxR, rOf }: { cx: number; cy: number; maxR: number; rOf(ring: number): number }, ringStep: number, dpr: number) {
  const left = 10 * dpr;
  const size = Math.min(11 * dpr, ringStep * 0.95);
  if (size < 7 * dpr) return;
  ctx.font = `${size}px ${LABEL_FONT}`;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = dpr;
  let ring = 0;
  for (const lane of shown) {
    for (const row of lane.rows) {
      const r = rOf(ring++);
      const y = cy - r;
      // Beside the circle, which leaves more room towards the top.
      const max = Math.min(cx - Math.sqrt(maxR ** 2 - r ** 2) - left - 18 * dpr, 150 * dpr);
      if (max < 14 * dpr) continue;
      const name = clipSound(ctx, lane.rows.length > 1 ? row.sound : laneTitle(lane), max);
      const from = left + 8 * dpr + ctx.measureText(name).width + 6 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(from, y);
      ctx.lineTo(cx, y);
      ctx.stroke();
      ctx.fillStyle = lane.track ? trackColor(lane.track) : hashColor(lane.id);
      ctx.fillRect(left, y - size / 2, 3 * dpr, size);
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.fillText(name, left + 8 * dpr, y);
    }
  }
}

// Piano roll: pitched notes on a keyboard, drums in their own lanes below.
// It uses hapColor and the layers, so everything keeps the colour it has in the Tracks and Orbit views.
const roll = new PianoRollRenderer({
  background: 'transparent',
  colorOf: (hap) => hapColor(hap as Hap),
  partOf: (hap) => {
    const { lane, row, track } = placeOf(hap as Hap);
    if (!track) return null;
    return { id: lane, row, name: shortName(track), color: trackColor(track), order: track.order };
  },
  emphasisOf: (hap) => emphasisOf(hap as Hap),
  focusAge: () => stageLink?.focusAge() ?? 9,
});

function drawRoll(ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number]) {
  const dpr = window.devicePixelRatio || 1;
  const { width: w, height: h } = ctx.canvas;
  labelColumn.width = roll.options.keyboardWidth;
  roll.setOptions({
    cyclesBefore: Math.abs(drawTime[0]),
    cyclesAfter: drawTime[1],
    // the roll draws in CSS pixels; hits are kept in canvas pixels
    onNoteDrawn: (hap, x, y, nw, nh) => stageHits.rect(hap as LinkHap, x * dpr, y * dpr, nw * dpr, nh * dpr),
  });
  ctx.save();
  ctx.scale(dpr, dpr);
  roll.render(ctx, w / dpr, h / dpr, time, haps);
  ctx.restore();
}

const scope = createScope({
  rows: (haps) => lanes.fit(haps).flatMap((lane) => lane.rows.map((row) => row.id)),
  rowOf: (hap) => placeOf(hap).row,
  colorOf: hapColor,
  emphasisOf,
  spotlight,
  labelOf: (hap) => {
    const midi = valueToMidi(hap.value);
    const { track } = placeOf(hap);
    return midi === null ? trackName(hap) : `${track ? shortName(track) : trackName(hap)} ${midiToName(Math.round(midi))}`;
  },
  hits: stageHits,
  output: ensureMaster,
});

/**
 * Builds the painter the app adds to patterns that don't draw anything
 * themselves. It reads the mode on every frame, so switching modes is instant.
 */
export function createDefaultPainter(getMode: () => VisualMode): Painter {
  return (ctx, time, haps, drawTime) => {
    background(ctx);
    stageHits.clear();
    labelColumn.width = 0;
    const mode = getMode();
    if (mode !== 'scope') scope.rest();
    switch (mode) {
      case 'tracks':
        return drawTracks(ctx, time, haps, drawTime);
      case 'orbit':
        return drawOrbit(ctx, time, haps);
      case 'pianoroll':
        return drawRoll(ctx, time, haps, drawTime);
      case 'scope':
        return scope.draw(ctx, time, haps);
      case 'off':
        return;
    }
  };
}
