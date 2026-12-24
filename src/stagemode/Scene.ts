import type { HitList, Emphasis, LinkHap } from '../codelink';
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
  /** How present each kind of instrument is, 0..1. */
  roles: Record<Role, number>;
  emphasis: (note: StageNote) => Emphasis;
  /** CSS pixels covered by the code column on the left. */
  inset: number;
  calm: boolean;
}

const TAU = Math.PI * 2;
const HORIZON = 0.6;
const FLOOR_DEPTH = 2;
const ROWS_PER_CYCLE = 20;
const FLOOR_POINTS = 150;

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

export class Scene {
  private colors = new ColorBank();
  private melodyRange = new Range(14);
  private bassRange = new Range(12);
  private chordRange = new Range(16);
  private bloomA = document.createElement('canvas');
  private bloomB = document.createElement('canvas');
  // set per frame
  private w = 0;
  private h = 0;
  private cx = 0;
  private sw = 0;
  private scale = 1;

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
    ctx.restore();
    this.bloom();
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
    g.addColorStop(HORIZON * 0.75, '#0b0d1e');
    g.addColorStop(HORIZON, '#171636');
    g.addColorStop(HORIZON + 0.001, '#070812');
    g.addColorStop(1, '#04050a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#cfd6ff';
    for (let i = 0; i < 130; i++) {
      const y = rand(i + 0.5) ** 1.4 * horizon;
      const twinkle = 0.5 + 0.5 * Math.sin(f.clock * (0.4 + rand(i + 9) * 1.1) + i);
      ctx.globalAlpha = (0.08 + 0.3 * rand(i + 3) * twinkle) * (1 - y / horizon);
      const s = 0.8 + rand(i + 5) * 1.1;
      ctx.fillRect(rand(i) * w, y, s, s);
    }
    ctx.globalAlpha = 1;
  }

  // ---- chords: curtains of light

  private chords(notes: StageNote[], f: Frame) {
    const { ctx, h, sw, cx } = this;
    this.chordRange.fit(notes.map((n) => n.midi ?? 60));
    ctx.globalCompositeOperation = 'lighter';
    const strips = 26;
    for (const n of notes) {
      const age = (f.time - n.begin) / f.cps;
      if (age < 0) continue;
      const since = (f.time - n.end) / f.cps;
      const env = clamp(age / 0.12) * (since > 0 ? Math.exp(-since * 2.6) : 0.72 + 0.28 * Math.exp(-age * 2.5));
      const a = env * this.strength(n, f) * (0.55 + 0.45 * clamp(n.gain));
      if (a < 0.01) continue;
      const p = this.chordRange.at(n.midi ?? 60);
      const seed = (n.midi ?? 60) * 1.7;
      const x0 = cx + (p - 0.5) * sw * 0.86 + Math.sin(f.clock * 0.21 + seed) * sw * 0.02;
      const width = sw * 0.21;
      const ray = this.colors.ray(n.color);
      // tense notes shiver; the rest sway
      const speed = n.tense ? 3.4 : 0.6;
      for (let i = 0; i < strips; i++) {
        const u = i / (strips - 1) - 0.5;
        const bell = Math.cos(u * Math.PI) ** 1.4;
        const wave = Math.sin(u * 7 + f.clock * speed + seed) * 0.5 + Math.sin(u * 17 - f.clock * speed * 0.7 + seed * 2) * 0.28;
        const fold = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * 23 + seed * 3 + f.clock * 0.5));
        const bottom = h * (0.5 + 0.05 * wave);
        const tall = h * (0.36 + 0.13 * fold + 0.06 * wave);
        ctx.globalAlpha = clamp(a * bell * fold * 0.5);
        ctx.drawImage(ray, x0 + u * width * 1.6, bottom - tall, (width * 1.6 * 2.2) / strips, tall);
      }
      if (since < 0) this.hitBox(n, x0 - width * 0.4, h * 0.12, width * 0.8, h * 0.4);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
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
      if (age >= 0 && age < 1) level = Math.max(level, Math.exp(-age * 9) * this.strength(n, f) * clamp(n.gain));
    }
    return level;
  }

  private drums(notes: StageNote[], f: Frame) {
    const p = f.roles.drums;
    if (p < 0.01) return;
    const { ctx, cx, h, sw } = this;
    const cy = h * 0.335;
    const kick = this.kickLevel(notes, f);
    const R = Math.min(h * 0.155, sw * 0.17) * (0.7 + 0.3 * p) * (1 + kick * 0.07);
    const kickColor = notes.find((n) => drumKind(n.sound) === 'kick')?.color ?? '#9fb4ff';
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
      const far = clamp(1 - ahead / FLOOR_DEPTH);
      const bar = row % ROWS_PER_CYCLE === 0;
      const here = live.filter((n) => n.begin <= t + 1e-6 && n.end > t + 1e-6);

      const hills = here.map((n) => {
        const u = (t - n.begin) / Math.max(n.end - n.begin, 1e-6);
        const sounding = n.begin <= f.time && n.end > f.time;
        const lit = sounding ? Math.exp(-Math.max(0, ahead) * 5) : 0;
        const at = this.bassRange.at(n.midi ?? 36) - 0.5;
        return { n, at, lit, up: this.strength(n, f) * clamp(n.gain, 0.4) * (1 - 0.55 * u) * (0.55 + 0.45 * lit) };
      });

      // the open edge is stroked; the closed shape under it hides the ridges behind
      const edge = new Path2D();
      for (let i = 0; i <= FLOOR_POINTS; i++) {
        const sx = -10 + (i / FLOOR_POINTS) * (w + 20);
        const world = ((sx - cx) * z) / (sw * 1.05);
        let up = 0.012 * p * (rand(row * 13 + i) + Math.sin(world * 9 + row * 0.35));
        for (const k of hills) {
          const d = (world - k.at) / 0.085;
          up += k.up * Math.exp(-d * d) * (0.95 + 0.05 * rand(row * 7 + i * 3));
        }
        const y = y0 - (up * h * 0.21) / z;
        if (i) edge.lineTo(sx, y);
        else edge.moveTo(sx, y);
      }
      const body = new Path2D(edge);
      body.lineTo(w + 10, h + 30);
      body.lineTo(-10, h + 30);
      body.closePath();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#070812';
      ctx.fill(body);
      const idle = (bar ? 0.5 : 0.2) * (0.25 + 0.75 * p) * (0.25 + 0.75 * far);
      ctx.strokeStyle = this.ridgePaint(hills, z, idle, far);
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

    // haze where the floor meets the sky
    const haze = ctx.createLinearGradient(0, horizon - h * 0.07, 0, horizon + h * 0.09);
    haze.addColorStop(0, 'rgba(96, 92, 200, 0)');
    haze.addColorStop(0.45, 'rgba(110, 104, 220, 0.15)');
    haze.addColorStop(1, 'rgba(96, 92, 200, 0)');
    ctx.fillStyle = haze;
    ctx.fillRect(-20, horizon - h * 0.07, w + 40, h * 0.16);
  }

  /** A stroke that is dim indigo along the flat and takes a note's colour on its hill. */
  private ridgePaint(hills: { n: StageNote; at: number; lit: number; up: number }[], z: number, idle: number, far: number) {
    const { ctx, w, cx, sw } = this;
    const flat = `rgba(118, 116, 210, ${idle.toFixed(3)})`;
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
      const a = clamp((0.4 + 0.6 * k.lit) * (0.35 + 0.65 * far) * clamp(k.up * 2.5));
      stops.push([x - spread, flat], [x, `rgba(${r}, ${gr}, ${b}, ${a.toFixed(3)})`], [x + spread, flat]);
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
          ctx.lineWidth = played ? 1.8 : 1;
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
      const size = 5.5 * loud * (1 + flash * 1.1);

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

      this.glow(n.color, x, y, size * (3.2 + 8 * flash), e * (age < 0 ? 0.22 : 0.4 + 0.6 * flash));
      ctx.globalAlpha = clamp(e * (age < 0 ? 0.4 : 0.8 + flash));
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
    const { ctx } = this;
    const src = ctx.canvas;
    const shrink = (to: HTMLCanvasElement, from: HTMLCanvasElement, by: number) => {
      const w = Math.max(1, Math.round(src.width / by));
      const h = Math.max(1, Math.round(src.height / by));
      if (to.width !== w || to.height !== h) {
        to.width = w;
        to.height = h;
      }
      const c = to.getContext('2d')!;
      c.globalCompositeOperation = 'copy';
      c.drawImage(from, 0, 0, w, h);
    };
    shrink(this.bloomA, src, 6);
    shrink(this.bloomB, this.bloomA, 24);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.globalAlpha = 0.3;
    ctx.drawImage(this.bloomA, 0, 0, src.width, src.height);
    ctx.globalAlpha = 0.28;
    ctx.drawImage(this.bloomB, 0, 0, src.width, src.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
}
