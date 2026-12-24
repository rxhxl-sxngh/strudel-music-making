import { PianoRollRenderer } from './pianoroll';
import { midiToName, valueToMidi } from './pianoroll/pitch';
import { ensureMaster } from './audio/output';
import { createPunchcard } from './views/punchcard';
import { createScope } from './views/scope';
import { drawSpiral } from './views/spiral';
import type { ViewKit } from './views/kit';
import { HitList, type Emphasis, type LinkHap } from './codelink';

export type VisualMode = 'tracks' | 'orbit' | 'pianoroll' | 'punchcard' | 'spiral' | 'scope' | 'off';

export const visualModes: { id: VisualMode; label: string }[] = [
  { id: 'tracks', label: 'Tracks' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'pianoroll', label: 'Piano roll' },
  { id: 'punchcard', label: 'Punchcard' },
  { id: 'spiral', label: 'Spiral' },
  { id: 'scope', label: 'Oscilloscope' },
  { id: 'off', label: 'Off' },
];

const begin = (hap: Hap) => (hap.whole ?? hap.part).begin.valueOf();
const end = (hap: Hap) => (hap.whole ?? hap.part).end.valueOf();

/** The name a hap is grouped by: its sound, or "note" for unnamed synth notes. */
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

let harmonyColor: ((hap: Hap, lightness: number) => string | null) | null = null;

/** Lets harmony colours override the colour of pitched notes while they are switched on. */
export function connectHarmony(colorOf: (hap: Hap, lightness: number) => string | null) {
  harmonyColor = colorOf;
}

/** Colour for a hap: harmony colours, then an explicit .color(), then a stable hue per track. */
export function hapColor(hap: Hap, lightness = 62): string {
  const harmony = harmonyColor?.(hap, lightness);
  if (harmony) return harmony;
  const c = hap.value?.color;
  if (typeof c === 'string') return c;
  return `hsl(${hashHue(trackName(hap)).toFixed(0)} 85% ${lightness}%)`;
}

/** Keeps track rows stable between frames so lanes don't jump around. */
class TrackOrder {
  private order = new Map<string, number>();
  /** Names in the order the code plays them, so lanes stay put when code is re-run mid-loop. */
  private rank: string[] = [];

  index(name: string): number {
    if (!this.order.has(name)) {
      const place = (n: string) => (this.rank.includes(n) ? this.rank.indexOf(n) : this.rank.length);
      const names = [...this.order.keys(), name].sort((a, b) => place(a) - place(b));
      this.order = new Map(names.map((n, i) => [n, i]));
    }
    return this.order.get(name)!;
  }
  names(): string[] {
    return [...this.order.keys()];
  }
  reset(rank = this.rank) {
    this.rank = rank;
    this.order.clear();
  }
}

const tracks = new TrackOrder();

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
  tracks.reset(haps && [...new Set(haps.map(trackName))]);
  roll.reset();
  punchcard.reset();
}

function background(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
}

/**
 * Tracks: one horizontal lane per sound, scrolling right to left past a
 * fixed playhead. Hits light up as they play.
 */
function drawTracks(ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number]) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  const [lookbehind, lookahead] = [Math.abs(drawTime[0]), drawTime[1]];
  const span = lookbehind + lookahead;
  const playheadX = (lookbehind / span) * w;
  const toX = (t: number) => playheadX + ((t - time) / span) * w;

  for (const hap of haps) tracks.index(trackName(hap));
  const names = tracks.names();
  const rows = Math.max(names.length, 1);
  const pad = 6 * dpr;
  const rowH = Math.min((h - pad * 2) / rows, 90 * dpr);
  const top = (h - rowH * rows) / 2;

  // cycle grid
  ctx.lineWidth = 1 * dpr;
  for (let c = Math.ceil(time - lookbehind); c <= time + lookahead; c++) {
    const x = toX(c);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + rowH * rows);
    ctx.stroke();
    for (let q = 1; q < 4; q++) {
      const xq = toX(c + q / 4);
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.moveTo(xq, top);
      ctx.lineTo(xq, top + rowH * rows);
      ctx.stroke();
    }
  }

  // lane backgrounds
  names.forEach((_, i) => {
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, top + i * rowH, w, rowH);
  });

  // haps
  for (const hap of haps) {
    const row = tracks.index(trackName(hap));
    const x0 = toX(begin(hap));
    const x1 = toX(end(hap));
    const active = hap.isActive(time);
    const past = end(hap) <= time;
    const gain = Math.min(Number(hap.value?.gain ?? 1), 1.5);
    const inset = rowH * (0.18 + (1 - Math.min(gain, 1)) * 0.2);
    const y = top + row * rowH + inset;
    const bh = rowH - inset * 2;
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
  ctx.font = `${12 * dpr}px ui-monospace, monospace`;
  ctx.textBaseline = 'middle';
  names.forEach((name, i) => {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(name, 8 * dpr, top + i * rowH + rowH / 2);
  });

  // playhead
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(playheadX, 0);
  ctx.lineTo(playheadX, h);
  ctx.stroke();
}

/**
 * Orbit: one revolution is one cycle. Each sound gets its own ring, and
 * hits sit at their position in the cycle while a hand sweeps around.
 */
function drawOrbit(ctx: CanvasRenderingContext2D, time: number, haps: Hap[]) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.min(w, h) * 0.45;
  const minR = maxR * 0.25;

  for (const hap of haps) tracks.index(trackName(hap));
  const names = tracks.names();
  const rings = Math.max(names.length, 1);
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
    const ring = tracks.index(trackName(hap));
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

// Piano roll: pitched notes on a keyboard, drums in their own lanes below.
// It uses hapColor, so each sound keeps the same colour as in the Tracks and Orbit views.
const roll = new PianoRollRenderer({
  background: 'transparent',
  colorOf: (hap) => hapColor(hap as Hap),
  emphasisOf: (hap) => emphasisOf(hap as Hap),
  focusAge: () => stageLink?.focusAge() ?? 9,
});

function drawRoll(ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number]) {
  const dpr = window.devicePixelRatio || 1;
  const { width: w, height: h } = ctx.canvas;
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

// The views in src/views share the lanes, colours and spotlight of the ones above.
const kit: ViewKit = {
  laneOf: (hap) => tracks.index(trackName(hap)),
  laneNames: () => tracks.names(),
  colorOf: hapColor,
  emphasisOf,
  spotlight,
  midiOf: (hap) => valueToMidi(hap.value),
  labelOf: (hap) => {
    const midi = valueToMidi(hap.value);
    return midi === null ? trackName(hap) : `${trackName(hap)} ${midiToName(Math.round(midi))}`;
  },
  hits: stageHits,
};
const punchcard = createPunchcard(kit);
const scope = createScope(kit, ensureMaster);

/**
 * Builds the painter the app adds to patterns that don't draw anything
 * themselves. It reads the mode on every frame, so switching modes is instant.
 */
export function createDefaultPainter(getMode: () => VisualMode): Painter {
  return (ctx, time, haps, drawTime) => {
    background(ctx);
    stageHits.clear();
    const mode = getMode();
    if (mode !== 'scope') scope.rest();
    switch (mode) {
      case 'tracks':
        return drawTracks(ctx, time, haps, drawTime);
      case 'orbit':
        return drawOrbit(ctx, time, haps);
      case 'pianoroll':
        return drawRoll(ctx, time, haps, drawTime);
      case 'punchcard':
        return punchcard.draw(ctx, time, haps);
      case 'spiral':
        return drawSpiral(ctx, time, haps, drawTime, kit);
      case 'scope':
        return scope.draw(ctx, time, haps);
      case 'off':
        return;
    }
  };
}
