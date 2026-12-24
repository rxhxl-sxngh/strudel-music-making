import type { HitList, Emphasis, LinkHap } from '../codelink';
import { HORIZON } from './filmLayout';
import { drumKind, type DrumKind, type Role } from './roles';
import { ColorBank } from './sprites';

/*
 * The Stage mode picture. Everything is worked out from the events around "now",
 * so nothing on screen is decoration that the code didn't ask for:
 *
 *   drums    an eclipse. One lap of the rim is one cycle; hits sit where they fall in it.
 *   bass     the floor. It rolls toward you, two cycles deep; a hill is a note, left is low.
 *   chords   curtains of light in the sky, one per chord note, left is low.
 *   melody   stars. Higher is higher in pitch; they drift left and ignite at the eclipse.
 *   texture  drifting dust.
 *
 * All five agree on "now": the eclipse, the lighting-up stars above it and the
 * front of the floor share the scene's centre line.
 *
 * A layer entering or leaving says so by name, in its colour, at its own
 * instrument, and sends a wave across the floor (or leaves embers behind). The
 * night takes on the colours of the layers that are playing.
 */

export interface StageNote {
  hap: LinkHap;
  layer: string;
  role: Role;
  sound: string;
  midi: number | null;
  begin: number;
  end: number;
  gain: number;
  color: string;
  tense: boolean;
  home: boolean;
  /** Repeats made by .delay(): seconds between them, and how much of each is left in the next. */
  echo: { gap: number; keep: number; wet: number } | null;
}

export interface StageLayer {
  key: string;
  name: string;
  role: Role;
  color: string;
  /** How present it is, 0..1. */
  presence: number;
  /** 0..1 over the last bars before it enters. */
  coming: number;
  /** Seconds since it entered or left, Infinity if it didn't while the stage was open. */
  entered: number;
  left: number;
}

export interface Frame {
  notes: StageNote[];
  /** Position in cycles. */
  time: number;
  /** Cycles per second, to turn cycle distances into seconds. */
  cps: number;
  /** Wall clock seconds, for slow ambient motion. */
  clock: number;
  /** How present each layer is, 0..1. Falls to 0 when a layer is muted. */
  presence: Map<string, number>;
  layers: StageLayer[];
  /** The part of the song that is playing, by its name in the code, and for how many seconds. */
  section: { name: string; age: number } | null;
  /** How present each kind of instrument is, 0..1. */
  roles: Record<Role, number>;
  emphasis: (note: StageNote) => Emphasis;
  /** CSS pixels covered by the code column on the left. */
  inset: number;
  calm: boolean;
}

const TAU = Math.PI * 2;
const FLOOR_DEPTH = 2;
const ROWS_PER_CYCLE = 20;
/** Points along a ridge: one per so many pixels, within these limits. */
const FLOOR_POINTS = { px: 6, min: 60, max: 150 };
/** The curtains of light are so soft that this many canvas pixels per CSS pixel are enough, which saves most of their cost. */
const SOFT_SCALE = 0.5;
/** How far from its middle a bass hill rises or colours the floor, in the floor's own width. */
const HILL_REACH = 0.26;
/** Seconds that a layer's name, or a section's, stays on the stage. */
export const NAME_SECONDS = 2.8;
/** Kicks and chords closer together than this many seconds light the stage less, so a roll can't make it flicker. */
const CALM_GAP = 0.34;
/** How much a layer colours the night. Chords set the mood of a song, drums only mark its time. */
const MOOD_WEIGHT: Record<Role, number> = { chords: 1, texture: 0.6, melody: 0.3, bass: 0.3, drums: 0.2 };
const LABEL_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

type Rgb = [number, number, number];
/** Colour of the floor, #070812. */
const GROUND: Rgb = [7, 8, 18];
/** A ridge of light running from the front of the floor to the horizon. */
interface Wave {
  rgb: Rgb;
  age: number;
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** Cheap stable noise in 0..1. */
const rand = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

class Range {
  lo = NaN;
  hi = NaN;
  constructor(private minSpan: number) {}
  fit(midis: number[]) {
    if (!midis.length) return;
    let lo = Math.min(...midis);
    let hi = Math.max(...midis);
    const short = this.minSpan - (hi - lo);
    if (short > 0) {
      lo -= short / 2;
      hi += short / 2;
    }
    if (Number.isNaN(this.lo)) {
      this.lo = lo;
      this.hi = hi;
    }
    this.lo += (lo - this.lo) * 0.06;
    this.hi += (hi - this.hi) * 0.06;
  }
  at(midi: number) {
    return clamp((midi - this.lo) / (this.hi - this.lo || 1), -0.1, 1.1);
  }
}

/**
 * A canvas for light that is added up from many faint layers. Colours are kept
 * more finely where the browser can (it ignores the option otherwise): rounding
 * each layer to 1/256 makes the sum visibly too bright.
 */
function smallCanvas(): CanvasRenderingContext2D {
  const options = { alpha: false, colorType: 'float16' };
  return document.createElement('canvas').getContext('2d', options) as CanvasRenderingContext2D;
}

export class Scene {
  private colors = new ColorBank();
  private melodyRange = new Range(14);
  private bassRange = new Range(12);
  private chordRange = new Range(16);
  private bloomA = smallCanvas();
  private bloomB = smallCanvas();
  /** The sky's softest lights are painted small and enlarged once: drawing them full size was half the cost of a frame. */
  private soft = smallCanvas();
  private strip = { top: 0, cw: 0, ch: 0 };
  // set per frame
  private w = 0;
  private h = 0;
  private cx = 0;
  private sw = 0;
  private scale = 1;
  private layers = new Map<string, StageLayer>();
  /** The colours of the layers playing now, mixed, and how much is playing, 0..1. */
  private mood: Rgb = [0, 0, 0];
  private fullness = 0;
  /** Lights in the sky that the floor reflects. */
  private mirrored: { sprite: HTMLCanvasElement; x: number; width: number; alpha: number }[] = [];

  constructor(
    private ctx: CanvasRenderingContext2D,
    private hits: HitList,
  ) {}

  draw(f: Frame) {
    const { ctx } = this;
    const canvas = ctx.canvas;
    this.scale = canvas.width / Math.max(1, canvas.clientWidth);
    this.w = canvas.width / this.scale;
    this.h = canvas.height / this.scale;
    this.sw = this.w - f.inset;
    this.cx = f.inset + this.sw / 2;
    this.hits.clear();
    this.mirrored = [];
    this.layers = new Map(f.layers.map((l) => [l.key, l]));
    this.setMood(f);

    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    this.sky(f);

    const by = (role: Role) => f.notes.filter((n) => n.role === role);
    ctx.save();
    const kick = f.calm ? 0 : this.kickLevel(by('drums'), f);
    if (kick > 0.01) {
      // the whole stage leans in a little on every kick
      const z = 1 + kick * 0.012;
      ctx.translate(this.cx, this.h * HORIZON);
      ctx.scale(z, z);
      ctx.translate(-this.cx, -this.h * HORIZON);
    }
    this.chords(by('chords'), f);
    this.texture(by('texture'), f);
    this.drums(by('drums'), f);
    this.floor(by('bass'), f);
    this.melody(by('melody'), f);
    if (!f.calm) for (const l of f.layers) this.embers(l);
    ctx.restore();
    this.bloom();
    this.names(f);
  }

  private setMood(f: Frame) {
    const sum = [0, 0, 0];
    let weight = 0;
    let present = 0;
    for (const l of f.layers) {
      const w = l.presence * MOOD_WEIGHT[l.role];
      this.colors.rgb(l.color).forEach((c, i) => (sum[i] += c * w));
      weight += w;
      present += l.presence;
    }
    const mean = sum.map((c) => c / Math.max(weight, 0.01));
    // Many colours average out to grey; bring back what tells the mix apart from it.
    const grey = (mean[0] + mean[1] + mean[2]) / 3;
    this.mood = mean.map((c) => clamp(grey * 0.8 + (c - grey) * 1.7, 0, 255)) as Rgb;
    this.fullness = present / Math.max(3, f.layers.length);
  }

  /** `base` with some of the song's present colour in it. */
  private tint(base: Rgb, amount: number): string {
    return `rgb(${base.map((c, i) => Math.round(c + (this.mood[i] - c) * amount * Math.min(1, this.fullness * 1.5))).join(' ')})`;
  }

  /** How strongly to draw a note: its layer's presence, and the code spotlight. */
  private strength(n: StageNote, f: Frame): number {
    const p = f.presence.get(n.layer) ?? 0;
    return f.emphasis(n) === 'dim' ? p * 0.12 : p;
  }

  private hitBox(n: StageNote, x: number, y: number, w: number, h: number) {
    const s = this.scale;
    this.hits.rect(n.hap, x * s, y * s, w * s, h * s);
  }

  private glow(color: string, x: number, y: number, r: number, alpha: number) {
    if (alpha <= 0.004 || r <= 0) return;
    this.ctx.globalAlpha = Math.min(1, alpha);
    this.ctx.drawImage(this.colors.glow(color), x - r, y - r, r * 2, r * 2);
  }

  // ---- sky

  private sky(f: Frame) {
    const { ctx, w, h } = this;
    const horizon = h * HORIZON;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#05060d');
    g.addColorStop(HORIZON * 0.5, this.tint([9, 11, 25], 0.05));
    g.addColorStop(HORIZON * 0.85, this.tint([16, 17, 40], 0.13));
    g.addColorStop(HORIZON, this.tint([26, 25, 60], 0.27));
    ctx.fillStyle = g;
    // The floor covers the rest.
    ctx.fillRect(0, 0, w, horizon + 2);
    ctx.fillStyle = '#cfd6ff';
    for (let i = 0; i < 130; i++) {
      const y = rand(i + 0.5) ** 1.4 * horizon;
      const twinkle = 0.5 + 0.5 * Math.sin(f.clock * (0.4 + rand(i + 9) * 1.1) + i);
      // the fuller the song, the more stars come out
      const out = clamp((0.45 + 0.75 * this.fullness - rand(i + 7)) * 4);
      ctx.globalAlpha = (0.08 + 0.42 * rand(i + 3) * twinkle) * (1 - y / horizon) * out;
      const s = 0.8 + rand(i + 5) * 1.3;
      ctx.fillRect(rand(i) * w, y, s, s);
    }
    ctx.globalAlpha = 1;
  }

  // ---- chords: curtains of light

  private chords(notes: StageNote[], f: Frame) {
    const { h, sw, cx } = this;
    this.chordRange.fit(notes.map((n) => n.midi ?? 60));
    const ctx = this.soft;
    let drawn = false;
    const begins = [...new Set(notes.map((n) => n.begin))].sort((a, b) => a - b);
    const gapBefore = (n: StageNote) => (n.begin - (begins[begins.indexOf(n.begin) - 1] ?? -Infinity)) / f.cps;
    for (const n of notes) {
      const age = (f.time - n.begin) / f.cps;
      if (age < 0) continue;
      const since = (f.time - n.end) / f.cps;
      // Stabs are narrow beams that hang in the air for a moment, held chords are wide curtains.
      const stab = clamp(1.25 - (n.end - n.begin) / f.cps / 0.8);
      const fall = since > 0 ? Math.exp(-since * (2.6 - 0.9 * stab)) : 0.72 + 0.28 * Math.exp(-age * 2.5);
      // as with kicks: struck fast, they shimmer instead of flicker
      const struck = f.calm ? 0 : clamp(gapBefore(n) / CALM_GAP) ** 2;
      const env = clamp(age / (struck < 1 ? 0.3 : 0.12)) * fall * (0.6 + 0.4 * struck + stab * 0.9 * struck * Math.exp(-age * 2.5));
      const a = env * this.strength(n, f) * (0.55 + 0.45 * clamp(n.gain));
      if (a < 0.01) continue;
      const p = this.chordRange.at(n.midi ?? 60);
      const seed = (n.midi ?? 60) * 1.7;
      // when the chords enter, the curtains part from the middle
      const open = f.calm ? 1 : 1 - Math.exp(-(this.layers.get(n.layer)?.entered ?? 9) * 2.2);
      const x0 = cx + (p - 0.5) * sw * 0.86 * open + Math.sin(f.clock * 0.21 + seed) * sw * 0.02;
      const width = sw * (0.21 - 0.12 * stab);
      const ray = this.colors.ray(n.color);
      // tense notes shiver; the rest sway
      const speed = n.tense ? 3.4 : 0.6;
      const strips = stab > 0.5 ? 14 : 22;
      if (!drawn) this.beginSoft(0, h * HORIZON);
      drawn = true;
      this.mirrored.push({ sprite: ray, x: x0, width: width * 1.5, alpha: a * 0.3 });
      for (let i = 0; i < strips; i++) {
        const u = i / (strips - 1) - 0.5;
        const bell = Math.cos(u * Math.PI) ** 1.4;
        const wave = Math.sin(u * 7 + f.clock * speed + seed) * 0.5 + Math.sin(u * 17 - f.clock * speed * 0.7 + seed * 2) * 0.28;
        const fold = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * 23 + seed * 3 + f.clock * 0.5));
        const bottom = h * (0.5 + 0.05 * wave);
        const tall = h * (0.36 + 0.13 * fold + 0.06 * wave);
        ctx.globalAlpha = clamp(a * bell * fold * 0.62);
        ctx.drawImage(ray, x0 + u * width * 1.6, bottom - tall, (width * 1.6 * 2.2) / strips, tall);
      }
      if (since < 0) this.hitBox(n, x0 - width * 0.4, h * 0.12, width * 0.8, h * 0.4);
    }
    if (drawn) this.endSoft();
  }

  /** Start painting soft lights on the small canvas, for the strip of the stage from `top` down. */
  private beginSoft(top: number, height: number) {
    const { soft, w } = this;
    const [cw, ch] = [Math.ceil(w * SOFT_SCALE), Math.ceil(height * SOFT_SCALE)];
    // Setting the size empties it, but making it anew every frame is slow.
    if (soft.canvas.width < cw || soft.canvas.height < ch || soft.canvas.width > cw * 2) {
      soft.canvas.width = cw;
      soft.canvas.height = Math.max(ch, Math.ceil(this.h * HORIZON * SOFT_SCALE));
    }
    soft.setTransform(1, 0, 0, 1, 0, 0);
    soft.globalAlpha = 1;
    soft.globalCompositeOperation = 'source-over';
    soft.fillStyle = '#000';
    // All of it: enlarging mixes in the pixels just outside the strip.
    soft.fillRect(0, 0, soft.canvas.width, soft.canvas.height);
    soft.setTransform(SOFT_SCALE, 0, 0, SOFT_SCALE, 0, -top * SOFT_SCALE);
    soft.globalCompositeOperation = 'lighter';
    this.strip = { top, cw, ch };
  }

  /** Add what was painted to the stage, as light. */
  private endSoft() {
    const { ctx, soft } = this;
    const { top, cw, ch } = this.strip;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(soft.canvas, 0, 0, cw, ch, 0, top, cw / SOFT_SCALE, ch / SOFT_SCALE);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- texture: dust on the wind

  private texture(notes: StageNote[], f: Frame) {
    const { ctx, h, sw } = this;
    ctx.globalCompositeOperation = 'lighter';
    for (const n of notes) {
      const age = f.time - n.begin;
      if (age < 0 || f.time > n.end + 0.3) continue;
      const env = clamp(age / 0.1) * clamp((n.end + 0.3 - f.time) / 0.3) * this.strength(n, f) * clamp(n.gain, 0.3);
      for (let i = 0; i < 70; i++) {
        const x = f.inset + ((rand(i) + f.clock * (0.015 + rand(i + 2) * 0.03)) % 1) * sw;
        const y = h * (0.1 + 0.75 * rand(i + 4)) + Math.sin(f.clock * 0.7 + i) * 14;
        this.glow(n.color, x, y, 3 + 9 * rand(i + 6), env * (0.15 + 0.4 * rand(i + 8)));
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // ---- drums: the eclipse

  private kickLevel(notes: StageNote[], f: Frame): number {
    let level = 0;
    for (const n of notes) {
      if (drumKind(n.sound) !== 'kick') continue;
      const age = (f.time - n.begin) / f.cps;
      if (age < 0 || age >= 1) continue;
      let gap = Infinity;
      for (const k of notes) if (k.begin < n.begin - 1e-6 && drumKind(k.sound) === 'kick') gap = Math.min(gap, (n.begin - k.begin) / f.cps);
      const softer = clamp(gap / CALM_GAP) ** 2;
      level = Math.max(level, Math.exp(-age * 9) * this.strength(n, f) * clamp(n.gain) * softer);
    }
    return f.calm ? level * 0.35 : level;
  }

  private drums(notes: StageNote[], f: Frame) {
    const p = f.roles.drums;
    if (p < 0.01) return;
    const { ctx, cx, h, sw } = this;
    const cy = h * 0.335;
    const kick = this.kickLevel(notes, f);
    const mine = f.layers.filter((l) => l.role === 'drums');
    const entered = Math.min(...mine.map((l) => l.entered));
    const swell = f.calm || entered > 3 ? 0 : 0.16 * Math.exp(-entered * 3.2) * Math.cos(entered * 7);
    const R = Math.min(h * 0.155, sw * 0.17) * (0.7 + 0.3 * p) * (1 + kick * 0.07 + swell);
    const kickColor = notes.find((n) => drumKind(n.sound) === 'kick')?.color ?? mine[0]?.color ?? '#9fb4ff';
    const cycle = Math.floor(f.time + 1e-6);
    const angle = (t: number) => (t - cycle) * TAU - Math.PI / 2;
    const orbit: Record<DrumKind, number> = { kick: 1, snare: 1.24, hat: 1.45, other: 1.64 };

    // corona
    ctx.globalCompositeOperation = 'lighter';
    this.glow(kickColor, cx, cy, R * (1.9 + kick * 0.9), p * (0.28 + 0.6 * kick));
    const rays = 72;
    ctx.strokeStyle = kickColor;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = p * (0.12 + 0.55 * kick);
    ctx.beginPath();
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * TAU + f.clock * 0.03;
      const len = R * (0.06 + (0.16 + 0.6 * kick) * rand(i) ** 2);
      ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.lineTo(cx + Math.cos(a) * (R + len), cy + Math.sin(a) * (R + len));
    }
    ctx.stroke();

    // drums on their way draw the rim: it closes on the beat they enter
    const coming = Math.max(0, ...mine.map((l) => l.coming));
    if (coming > 0) {
      ctx.globalAlpha = 0.35 + 0.5 * coming;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.12, -Math.PI / 2, coming * TAU - Math.PI / 2);
      ctx.stroke();
    }
    // and light the sky once when they do
    if (entered < 2) {
      const u = entered / 2;
      this.glow(kickColor, cx, cy, R * (2 + 2.6 * Math.sqrt(u)), 0.55 * (1 - u) ** 2 * Math.min(1, entered * 6));
      for (let i = 0; i < 3 && !f.calm; i++) {
        const v = clamp((entered - i * 0.16) / 1.7);
        if (v <= 0 || v >= 1) continue;
        ctx.globalAlpha = 0.5 * (1 - v) ** 2;
        ctx.lineWidth = 3 * (1 - v) + 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, R * (1 + 3.4 * (1 - (1 - v) ** 2)), 0, TAU);
        ctx.stroke();
      }
    }
    this.mirrored.push({ sprite: this.colors.ray(kickColor), x: cx, width: R * 1.5, alpha: p * (0.16 + 0.34 * kick) });

    // a kick sends a ring outward
    for (const n of notes) {
      if (drumKind(n.sound) !== 'kick') continue;
      const age = (f.time - n.begin) / f.cps;
      if (age < 0 || age > 0.9) continue;
      const u = age / 0.9;
      ctx.globalAlpha = (1 - u) ** 2 * 0.7 * this.strength(n, f);
      ctx.strokeStyle = n.color;
      ctx.lineWidth = 5 * (1 - u) + 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1 + 1.9 * (1 - (1 - u) ** 2)), 0, TAU);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';

    // the dark disc and its rim
    ctx.globalAlpha = p;
    ctx.fillStyle = '#04050b';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = p * (0.55 + 0.45 * kick);
    ctx.strokeStyle = kickColor;
    ctx.lineWidth = 2 + 3 * kick;
    ctx.stroke();

    // faint orbits for the kinds in use, and the beats of the cycle
    ctx.strokeStyle = '#aab4ff';
    ctx.lineWidth = 1;
    for (const kind of new Set(notes.map((n) => drumKind(n.sound)))) {
      if (kind === 'kick') continue;
      ctx.globalAlpha = p * 0.09;
      ctx.beginPath();
      ctx.arc(cx, cy, R * orbit[kind], 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = p * 0.3;
    for (let q = 0; q < 4; q++) {
      const a = (q / 4) * TAU - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.86, cy + Math.sin(a) * R * 0.86);
      ctx.lineTo(cx + Math.cos(a) * R * 0.94, cy + Math.sin(a) * R * 0.94);
      ctx.stroke();
    }

    // this cycle's hits
    ctx.globalCompositeOperation = 'lighter';
    for (const n of notes) {
      if (n.begin < cycle - 1e-6 || n.begin >= cycle + 1 - 1e-6) continue;
      const kind = drumKind(n.sound);
      const a = angle(n.begin);
      const age = (f.time - n.begin) / f.cps;
      const flash = age >= 0 ? Math.exp(-age * 7) : 0;
      const s = this.strength(n, f);
      const r = R * orbit[kind];
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      const base = (age >= 0 ? 0.6 : 0.3) * s;
      const size = R * (kind === 'hat' ? 0.05 : kind === 'snare' ? 0.1 : 0.12) * (0.6 + 0.4 * clamp(n.gain)) * (1 + flash * 0.9);
      ctx.fillStyle = n.color;
      ctx.strokeStyle = n.color;
      ctx.globalAlpha = clamp(base + flash * s);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.beginPath();
      if (kind === 'kick') ctx.arc(0, 0, size, 0, TAU);
      else if (kind === 'snare') {
        ctx.moveTo(size * 1.3, 0);
        ctx.lineTo(0, size * 0.8);
        ctx.lineTo(-size * 1.3, 0);
        ctx.lineTo(0, -size * 0.8);
      } else if (kind === 'hat') ctx.rect(-size * 1.6, -size * 0.35, size * 3.2, size * 0.7);
      else {
        ctx.moveTo(size, 0);
        ctx.lineTo(-size * 0.7, size * 0.8);
        ctx.lineTo(-size * 0.7, -size * 0.8);
      }
      ctx.fill();
      ctx.restore();
      if (f.emphasis(n) === 'focus') this.ring(x, y, size * 2.2);
      this.glow(n.color, x, y, size * (3 + 5 * flash), s * (0.12 + 0.8 * flash));
      // snares throw shards, hats spit a spark
      if (flash > 0.02 && kind !== 'kick' && !f.calm) {
        const count = kind === 'snare' ? 18 : 4;
        const reach = R * (kind === 'snare' ? 1.1 : 0.45);
        const seed = n.begin * 97;
        ctx.lineWidth = kind === 'snare' ? 2 : 1.2;
        ctx.globalAlpha = clamp(flash * s * 1.2);
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const b = a + (rand(seed + i) - 0.5) * (kind === 'snare' ? 2.6 : 0.9);
          const d = reach * (0.3 + 0.7 * rand(seed + i + 50)) * (1 - Math.exp(-age * 9));
          const len = size * (0.5 + rand(seed + i + 80)) * flash * 1.6;
          ctx.moveTo(x + Math.cos(b) * d, y + Math.sin(b) * d);
          ctx.lineTo(x + Math.cos(b) * (d + len), y + Math.sin(b) * (d + len));
        }
        ctx.stroke();
      }
      const box = Math.max(size * 1.6, 9);
      this.hitBox(n, x - box, y - box, box * 2, box * 2);
    }

    // the hand
    const a = angle(f.time);
    ctx.globalAlpha = p * 0.5;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, R, a - 0.5, a);
    ctx.stroke();
    this.glow('#ffffff', cx + Math.cos(a) * R, cy + Math.sin(a) * R, 12, p * 0.95);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // ---- bass: the floor

  private floor(notes: StageNote[], f: Frame) {
    const { ctx, w, h, cx, sw } = this;
    const horizon = h * HORIZON;
    const p = f.roles.bass;
    this.bassRange.fit(notes.map((n) => n.midi ?? 36));
    const live = notes.filter((n) => n.end > f.time - 0.4 && this.strength(n, f) > 0.01);
    const waves: Wave[] = f.layers.filter((l) => l.entered < 2.4).map((l) => ({ rgb: this.colors.rgb(l.color), age: l.entered }));
    if (f.section && f.section.age < 2.4) waves.push({ rgb: this.mood.map((c) => 90 + c * 0.65) as Rgb, age: f.section.age });
    const lift = f.calm ? 0 : 0.1;
    const points = Math.round(clamp(w / FLOOR_POINTS.px, FLOOR_POINTS.min, FLOOR_POINTS.max));

    // Solid ground, so the sky never shows through.
    ctx.fillStyle = '#070812';
    ctx.fillRect(-20, horizon, w + 40, h - horizon + 20);

    // Far to near, each ridge hiding what is behind it.
    const first = Math.ceil((f.time + FLOOR_DEPTH) * ROWS_PER_CYCLE);
    const last = Math.floor((f.time - 0.12) * ROWS_PER_CYCLE);
    for (let row = first; row >= last; row--) {
      const t = row / ROWS_PER_CYCLE;
      const ahead = t - f.time;
      const z = 1.35 + ahead * 2.6;
      if (z < 0.6) continue;
      const y0 = horizon + (h * 1.02 - horizon) / z;
      // Everything behind is above this ridge, and the next one covers what is below it, so fill no further than that.
      const zNext = z - 2.6 / ROWS_PER_CYCLE;
      const foot = zNext < 0.6 ? h + 30 : horizon + (h * 1.02 - horizon) / zNext + 2;
      const far = clamp(1 - ahead / FLOOR_DEPTH);
      const bar = row % ROWS_PER_CYCLE === 0;
      const here = live.filter((n) => n.begin <= t + 1e-6 && n.end > t + 1e-6);

      const hills = here.map((n) => {
        const u = (t - n.begin) / Math.max(n.end - n.begin, 1e-6);
        const sounding = n.begin <= f.time && n.end > f.time;
        const lit = sounding ? Math.exp(-Math.max(0, ahead) * 5) : 0;
        const at = this.bassRange.at(n.midi ?? 36) - 0.5;
        return { n, at, lit, up: this.strength(n, f) * clamp(n.gain, 0.4) * (1 - 0.55 * u) * (0.6 + 0.4 * lit) };
      });
      // where the light of something that just changed passes this ridge
      const passing = waves.map((k) => ({ rgb: k.rgb, a: Math.exp(-(((ahead - k.age * 1.05) / 0.2) ** 2)) * clamp((2.4 - k.age) / 1.2) }));
      const swell = Math.max(0, ...passing.map((k) => k.a));

      // Far away the ground's own roughness is less than a pixel, so an empty ridge needs few points.
      const empty = !hills.length && swell <= 0.02;
      const n = empty && (0.02 * p * h * 0.21) / z < 0.5 ? Math.round(points / 4) : points;
      const edge = new Path2D();
      const body = new Path2D();
      let inBody = false;
      const x = (i: number) => -10 + (i / n) * (w + 20);
      for (let i = 0; i <= n; i++) {
        const sx = x(i);
        const world = ((sx - cx) * z) / (sw * 1.05);
        let up = 0.012 * p * (rand(row * 13 + i) + Math.sin(world * 9 + row * 0.35));
        if (swell > 0.02) up += lift * swell * (0.75 + 0.25 * Math.sin(world * 5 + row * 0.8));
        let raised = swell > 0.02;
        for (const k of hills) {
          if (Math.abs(world - k.at) > HILL_REACH) continue;
          raised = true;
          const d = (world - k.at) / 0.085;
          up += k.up * Math.exp(-d * d) * (0.95 + 0.05 * rand(row * 7 + i * 3));
        }
        const y = y0 - (up * h * 0.21) / z;
        if (i) edge.lineTo(sx, y);
        else edge.moveTo(sx, y);
        // Only what rises can hide the ridges behind, so only that is filled.
        if (raised) {
          if (!inBody) body.moveTo(sx, foot);
          body.lineTo(sx, y);
        } else if (inBody) body.lineTo(x(i - 1), foot);
        inBody = raised;
      }
      if (inBody) body.lineTo(w + 10, foot);
      ctx.globalAlpha = 1;
      if (!empty) {
        // the hill itself is lit from inside, so a bass reads as land and not as a wire
        ctx.fillStyle = this.ridgePaint(hills, z, '#070812', far, 0.26, GROUND);
        ctx.fill(body);
      }
      const idle = (bar ? 0.5 : 0.24) * (0.3 + 0.7 * p) * (0.25 + 0.75 * far);
      let [cr, cg, cb] = [118, 116, 210];
      let ca = idle;
      for (const { rgb, a } of passing) {
        cr += (rgb[0] - cr) * a;
        cg += (rgb[1] - cg) * a;
        cb += (rgb[2] - cb) * a;
        ca = Math.max(ca, a * 0.85);
      }
      ctx.strokeStyle = this.ridgePaint(hills, z, `rgba(${cr | 0}, ${cg | 0}, ${cb | 0}, ${ca.toFixed(3)})`, far);
      ctx.lineWidth = (bar ? 1.8 : 1.1) * clamp(1.5 / z, 0.6, 2);
      ctx.stroke(edge);

      if (Math.abs(ahead) < 0.5 / ROWS_PER_CYCLE) {
        for (const k of hills) {
          const x = cx + (k.at * sw * 1.05) / z;
          const peak = y0 - (k.up * h * 0.21) / z;
          ctx.globalCompositeOperation = 'lighter';
          this.glow(k.n.color, x, peak, h * 0.2, 0.5 * k.up);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          if (f.emphasis(k.n) === 'focus') this.ring(x, peak, 16);
        }
      }
      for (const k of hills) {
        const x = cx + (k.at * sw * 1.05) / z;
        const half = (0.11 * sw) / z;
        const tall = (k.up * h * 0.21) / z;
        this.hitBox(k.n, x - half, y0 - tall, half * 2, tall + 6);
      }
    }

    // the sky's lights, reflected in the far end of the floor
    const shore = horizon - h * 0.03;
    this.beginSoft(shore, h * 0.26);
    for (const m of this.mirrored) {
      if (m.alpha < 0.01) continue;
      const { soft } = this;
      soft.globalAlpha = clamp(m.alpha, 0, 0.5);
      soft.save();
      soft.translate(m.x, shore);
      soft.scale(1, -1);
      soft.drawImage(m.sprite, -m.width / 2, -h * 0.26, m.width, h * 0.26);
      soft.restore();
    }
    this.endSoft();

    // haze where the floor meets the sky
    const [mr, mg, mb] = [110, 104, 220].map((c, i) => Math.round(c + (this.mood[i] - c) * 0.45 * Math.min(1, this.fullness)));
    const haze = ctx.createLinearGradient(0, horizon - h * 0.07, 0, horizon + h * 0.09);
    haze.addColorStop(0, `rgba(${mr}, ${mg}, ${mb}, 0)`);
    haze.addColorStop(0.45, `rgba(${mr}, ${mg}, ${mb}, 0.16)`);
    haze.addColorStop(1, `rgba(${mr}, ${mg}, ${mb}, 0)`);
    ctx.fillStyle = haze;
    ctx.fillRect(-20, horizon - h * 0.07, w + 40, h * 0.16);
  }

  /** Paint that is `flat` along the plain and takes a note's colour on its hill, mixed into the colour `over` if that is given. */
  private ridgePaint(hills: { n: StageNote; at: number; lit: number; up: number }[], z: number, flat: string, far: number, strength = 1, over?: Rgb) {
    const { ctx, w, cx, sw } = this;
    if (!hills.length) return flat;
    const g = ctx.createLinearGradient(0, 0, w, 0);
    const stops: [number, string][] = [
      [0, flat],
      [1, flat],
    ];
    for (const k of hills) {
      const x = (cx + (k.at * sw * 1.05) / z) / w;
      const spread = (0.2 * sw) / z / w;
      const [r, gr, b] = this.colors.rgb(k.n.color);
      const a = strength * clamp((0.5 + 0.5 * k.lit) * (0.35 + 0.65 * far) * clamp(k.up * 2.5));
      // On solid ground the mix can be worked out here, which takes one fill instead of two.
      const peak = over ? `rgb(${[r, gr, b].map((c, i) => Math.round(over[i] + (c - over[i]) * a)).join(', ')})` : `rgba(${r}, ${gr}, ${b}, ${a.toFixed(3)})`;
      stops.push([x - spread, flat], [x, peak], [x + spread, flat]);
    }
    for (const [at, color] of stops.sort((a, b) => a[0] - b[0])) if (at >= 0 && at <= 1) g.addColorStop(at, color);
    return g;
  }

  // ---- melody: stars that ignite

  private melody(notes: StageNote[], f: Frame) {
    const { ctx, h, sw, cx } = this;
    this.melodyRange.fit(notes.map((n) => n.midi ?? 60));
    const top = h * 0.09;
    const bottom = h * 0.53;
    const xOf = (t: number) => cx + (t - f.time) * sw * 0.4;
    const yOf = (n: StageNote) => bottom - this.melodyRange.at(n.midi ?? 60) * (bottom - top);
    // stars fade out before they reach the code column or the right edge
    const edge = (x: number) => clamp((x - f.inset) / 70) * clamp((this.w - x) / 70);
    const unit = clamp(Math.min(h * 0.0105, sw * 0.012), 5.5, 11);

    // the line through the notes: the shape of the tune, one per layer
    const lines = new Map<string, StageNote[]>();
    for (const n of notes) {
      const line = lines.get(n.layer);
      if (line) line.push(n);
      else lines.set(n.layer, [n]);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const line of lines.values()) {
      line.sort((a, b) => a.begin - b.begin || (b.midi ?? 0) - (a.midi ?? 0));
      let prev: StageNote | null = null;
      for (const n of line) {
        if (prev && n.begin - prev.begin < 1e-6) continue;
        // a rest longer than half a cycle ends the phrase
        if (prev && n.begin - prev.end < 0.5) {
          const x0 = xOf(prev.begin);
          const x1 = xOf(n.begin);
          const y0 = yOf(prev);
          const y1 = yOf(n);
          const played = n.begin <= f.time;
          ctx.globalAlpha = clamp((played ? 0.5 : 0.12) * this.strength(n, f) * edge((x0 + x1) / 2));
          ctx.strokeStyle = n.color;
          ctx.lineWidth = unit * (played ? 0.36 : 0.18);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          const mid = (x0 + x1) / 2;
          ctx.bezierCurveTo(mid, y0, mid, y1, x1, y1);
          ctx.stroke();
        }
        prev = n;
      }
    }

    for (const n of notes) {
      const age = (f.time - n.begin) / f.cps;
      const s = this.strength(n, f);
      const loud = 0.55 + 0.45 * clamp(n.gain * 1.4);
      let x = xOf(n.begin);
      let y = yOf(n);
      const e = edge(x) * s;
      if (e < 0.01) continue;
      const active = age >= 0 && f.time < n.end;
      const flash = age >= 0 ? Math.exp(-age * 4) : 0;
      if (n.tense && active && !f.calm) {
        x += Math.sin(f.clock * 47) * 1.6;
        y += Math.sin(f.clock * 53) * 1.6;
      }
      const size = unit * loud * (1 + flash * 1.1);

      // .delay() repeats a note: each echo lights up where "now" was when it was heard
      if (n.echo && age > n.echo.gap) {
        for (let k = 1, left = n.echo.wet; k <= 6 && left > 0.05; k++, left *= n.echo.keep) {
          const since = age - k * n.echo.gap;
          if (since < 0) break;
          const ex = xOf(n.begin + k * n.echo.gap * f.cps);
          const fade = clamp(left * 1.6) * Math.exp(-since * 1.1) * s * edge(ex);
          this.glow(n.color, ex, y, size * (2.5 + 5 * Math.exp(-since * 4)), fade);
          ctx.globalAlpha = clamp(fade);
          ctx.strokeStyle = n.color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(ex, y, size * (0.7 + 1.2 * (1 - Math.exp(-since * 2))), 0, TAU);
          ctx.stroke();
        }
      }
      // a held note sends slow ripples for as long as it lasts
      if (active && (n.end - n.begin) / f.cps > 0.9 && !f.calm) {
        for (const u of [(age / 1.8) % 1, (age / 1.8 + 0.5) % 1]) {
          if (age < u * 1.8) continue;
          ctx.globalAlpha = 0.4 * (1 - u) ** 2 * e;
          ctx.strokeStyle = n.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(xOf(f.time), y, size * (1 + 9 * u), 0, TAU);
          ctx.stroke();
        }
        this.glow(n.color, xOf(f.time), y, size * 4, 0.5 * e);
      }

      // held notes leave a streak as long as they last
      const x1 = Math.min(xOf(Math.min(n.end, Math.max(f.time, n.begin))), this.w);
      if (age >= 0 && x1 > x) {
        const g = ctx.createLinearGradient(x, 0, x1 + 1, 0);
        const [r, gr, b] = this.colors.rgb(n.color);
        g.addColorStop(0, `rgba(${r}, ${gr}, ${b}, 0.2)`);
        g.addColorStop(1, `rgba(${r}, ${gr}, ${b}, ${active ? 0.9 : 0.3})`);
        ctx.globalAlpha = e * loud;
        ctx.fillStyle = g;
        ctx.fillRect(x, y - size * 0.22, x1 - x, size * 0.44);
      }

      this.glow(n.color, x, y, size * (3.4 + 8 * flash), e * (age < 0 ? 0.3 : 0.45 + 0.55 * flash));
      ctx.globalAlpha = clamp(e * (age < 0 ? 0.5 : 0.8 + flash));
      ctx.fillStyle = n.color;
      this.star(x, y, size * (n.tense ? 1.5 : 0.8), n.tense);
      if (flash > 0.25) {
        ctx.fillStyle = '#fff';
        ctx.globalAlpha = clamp(e * flash);
        this.star(x, y, size * (n.tense ? 0.9 : 0.5), n.tense);
      }
      if (n.home) {
        // home notes wear a halo, so they read without colour too
        ctx.globalAlpha = clamp(e * (age < 0 ? 0.3 : 0.75));
        ctx.strokeStyle = n.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y, size * 1.7 + 10 * (1 - flash) * (age >= 0 ? 0.4 : 0), 0, TAU);
        ctx.stroke();
      }

      // sparks that rise from the note, further for higher pitches
      if (age >= 0 && age < 1.5 && !f.calm) {
        const lift = h * (0.05 + 0.13 * this.melodyRange.at(n.midi ?? 60));
        const seed = n.begin * 61 + (n.midi ?? 0);
        for (let i = 0; i < 16; i++) {
          const life = 0.6 + 0.9 * rand(seed + i);
          const u = age / life;
          if (u >= 1) continue;
          const out = 1 - (1 - u) ** 2;
          const px = x + (rand(seed + i + 30) - 0.5) * 90 * out;
          const py = y - lift * out * (0.3 + rand(seed + i + 60)) + 8 * u * u;
          this.glow(n.color, px, py, 2.5 + 4 * rand(seed + i + 90) * (1 - u), e * loud * (1 - u));
        }
      }
      if (f.emphasis(n) === 'focus') this.ring(x, y, size * 2.4);
      const box = Math.max(size * 1.8, 11);
      this.hitBox(n, x - box, y - box, box * 2 + Math.max(0, x1 - x), box * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  private star(x: number, y: number, r: number, spiky: boolean) {
    const { ctx } = this;
    ctx.beginPath();
    if (!spiky) ctx.arc(x, y, r, 0, TAU);
    else {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU - Math.PI / 2;
        const d = i % 2 ? r * 0.32 : r;
        ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      }
      ctx.closePath();
    }
    ctx.fill();
  }

  // ---- entering and leaving

  /** What is left of a layer that dropped out: sparks in its colour, falling from where it was. */
  private embers(l: StageLayer) {
    if (l.left > 2.6 || l.role === 'texture') return;
    const { ctx, h, sw, cx } = this;
    ctx.globalCompositeOperation = 'lighter';
    const R = Math.min(h * 0.155, sw * 0.17);
    for (let i = 0; i < 34; i++) {
      const life = 1.3 + 1.3 * rand(i + 40);
      const u = l.left / life;
      if (u >= 1) continue;
      const a = rand(i) * TAU;
      let x = cx + (rand(i) - 0.5) * sw * 0.8;
      let y = h * (0.18 + 0.3 * rand(i + 11));
      if (l.role === 'drums') [x, y] = [cx + Math.cos(a) * R, h * 0.335 + Math.sin(a) * R];
      if (l.role === 'bass') y = h * (0.68 + 0.25 * rand(i + 11));
      x += (rand(i + 20) - 0.5) * h * 0.14 * u;
      // the floor's sparks rise, the sky's fall
      y += (l.role === 'bass' ? -0.2 : 0.24) * h * u * u * (0.5 + rand(i + 30));
      this.glow(l.color, x, y, 3 + 6 * rand(i + 50) * (1 - u), 0.9 * (1 - u) * Math.min(1, u * 8));
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** The names of what just changed, as the code has them. Drawn over the bloom, so they stay sharp. */
  private names(f: Frame) {
    const { ctx, h, sw, cx } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const spots: Record<Role, [number, number]> = {
      drums: [cx, h * 0.335],
      chords: [cx - sw * 0.29, h * 0.2],
      melody: [cx + sw * 0.29, h * 0.2],
      bass: [cx, h * 0.72],
      texture: [cx, h * 0.1],
    };
    const size = clamp(sw * 0.026, 14, 30);
    const used: Partial<Record<Role, number>> = {};
    const write = (text: string, x: number, y: number, px: number, color: string, age: number) => {
      ctx.globalAlpha = clamp(age / 0.2) * clamp((NAME_SECONDS - age) / 0.9);
      ctx.font = `600 ${px}px ${LABEL_FONT}`;
      ctx.strokeStyle = 'rgba(5, 6, 13, 0.75)';
      ctx.lineWidth = px * 0.28;
      ctx.strokeText(text, x, y, sw * 0.9);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y, sw * 0.9);
    };
    for (const l of f.layers) {
      const age = Math.min(l.entered, l.left);
      if (age > NAME_SECONDS) continue;
      const line = (used[l.role] = (used[l.role] ?? 0) + 1) - 1;
      const [x, y] = spots[l.role];
      const [r, g, b] = this.colors.rgb(l.color).map((c) => Math.round(c + (255 - c) * 0.35));
      write(`${l.left < l.entered ? '−' : '+'} ${l.name}`, x, y + line * size * 1.5, size, `rgb(${r} ${g} ${b})`, age);
    }
    if (f.section && f.section.age < NAME_SECONDS) write(f.section.name, cx, h * 0.6, size * 1.7, '#f4f5ff', f.section.age);
    ctx.globalAlpha = 1;
  }

  /** White outline on the note whose code is being pointed at. */
  private ring(x: number, y: number, r: number) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // ---- bloom: bright things bleed light. Two shrunken copies are far cheaper than a blur.

  private bloom() {
    const { ctx, bloomA, bloomB } = this;
    const src = ctx.canvas;
    const shrink = (to: CanvasRenderingContext2D, from: HTMLCanvasElement, by: number) => {
      const w = Math.max(1, Math.round(src.width / by));
      const h = Math.max(1, Math.round(src.height / by));
      if (to.canvas.width !== w || to.canvas.height !== h) {
        to.canvas.width = w;
        to.canvas.height = h;
      }
      to.globalCompositeOperation = 'copy';
      to.globalAlpha = 1;
      to.drawImage(from, 0, 0, w, h);
    };
    shrink(bloomA, src, 6);
    shrink(bloomB, bloomA.canvas, 24);
    // Mix the two while they are small, so that the big canvas is painted over once.
    bloomA.globalAlpha = 0.3;
    bloomA.drawImage(bloomA.canvas, 0, 0);
    bloomA.globalCompositeOperation = 'lighter';
    bloomA.globalAlpha = 0.28;
    bloomA.drawImage(bloomB.canvas, 0, 0, bloomA.canvas.width, bloomA.canvas.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.globalAlpha = 1;
    ctx.drawImage(bloomA.canvas, 0, 0, src.width, src.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
}
