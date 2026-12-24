import { isBlackKey, midiToName, valueToMidi } from './pitch';

export interface SpanLike {
  begin: number | { valueOf(): number };
  end: number | { valueOf(): number };
}

export interface HapLike {
  whole?: SpanLike | null;
  value: unknown;
}

export interface PatternLike {
  queryArc(begin: number, end: number): HapLike[];
}

export interface PianoRollSource {
  now(): number;
  pattern(): PatternLike | null | undefined;
  isPlaying?(): boolean;
}

/** The part of the song a hap belongs to, for grouping by layer instead of by sound. */
export interface Part {
  id: string;
  /** Lane for events without a pitch. */
  row: string;
  name: string;
  color: string;
  /** Position among the parts; lanes and legend follow it. */
  order: number;
}

export interface PianoRollOptions {
  cyclesBefore: number;
  cyclesAfter: number;
  minSemitones: number;
  keyboardWidth: number;
  drumLaneHeight: number;
  maxDrumFraction: number;
  palette: string[];
  background: string;
  colorOf?: (hap: HapLike, sound: string) => string | undefined;
  /** Groups lanes and the legend by part of the song. Null (or no function) groups by sound. */
  partOf?: (hap: HapLike) => Part | null;
  /** 'focus' outlines a note, 'dim' fades it, e.g. to spotlight the notes from one piece of code. */
  emphasisOf?: (hap: HapLike) => 'focus' | 'dim' | null;
  /** Seconds since the spotlight changed; focused notes flare for a moment after a change. */
  focusAge?: () => number;
  /** Called with where each note was drawn (in the context's units), e.g. for hover hit-testing. */
  onNoteDrawn?: (hap: HapLike, x: number, y: number, w: number, h: number) => void;
}

export const DEFAULT_PALETTE = [
  '#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#da77f2',
  '#ff922b', '#3bc9db', '#f783ac', '#a9e34b', '#9775fa',
];

const DEFAULTS: PianoRollOptions = {
  cyclesBefore: 3,
  cyclesAfter: 1,
  minSemitones: 18,
  keyboardWidth: 46,
  drumLaneHeight: 22,
  maxDrumFraction: 0.4,
  palette: DEFAULT_PALETTE,
  background: '#12131a',
};

interface NoteEvent {
  begin: number;
  end: number;
  midi: number | null;
  sound: string;
  part: Part | null;
  /** Lane for unpitched events. */
  lane: string;
  color: string;
  gain: number;
  hap: HapLike;
}

export class PianoRollRenderer {
  private opts: PianoRollOptions;
  private colors = new Map<string, string>();
  /** Lanes for unpitched events, in the order drawn. */
  private drumLanes: { id: string; sound: string; part: Part | null }[] = [];
  private lo = 48;
  private hi = 72;

  constructor(options: Partial<PianoRollOptions> = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  get options(): PianoRollOptions {
    return this.opts;
  }

  setOptions(options: Partial<PianoRollOptions>) {
    this.opts = { ...this.opts, ...options };
  }

  /** Forget lanes, colours and range, e.g. after new code is evaluated. */
  reset() {
    this.colors.clear();
    this.drumLanes = [];
  }

  colorFor(sound: string): string {
    let c = this.colors.get(sound);
    if (!c) {
      const p = this.opts.palette;
      c = p[this.colors.size % p.length];
      this.colors.set(sound, c);
    }
    return c;
  }

  private collect(haps: HapLike[]): NoteEvent[] {
    const seen = new Set<string>();
    const out: NoteEvent[] = [];
    for (const hap of haps) {
      if (!hap.whole) continue;
      const begin = Number(hap.whole.begin);
      const end = Number(hap.whole.end);
      if (begin < 0) continue;
      const v = (typeof hap.value === 'object' && hap.value !== null ? hap.value : { value: hap.value }) as Record<string, unknown>;
      const midi = valueToMidi(hap.value);
      const sound = typeof v.s === 'string' ? v.s : midi !== null ? 'triangle' : 'event';
      const part = this.opts.partOf?.(hap) ?? null;
      const lane = part?.row ?? sound;
      const key = `${begin}|${end}|${midi}|${sound}|${part?.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const color = this.opts.colorOf?.(hap, sound) ?? (typeof v.color === 'string' ? v.color : this.colorFor(sound));
      const gain = typeof v.gain === 'number' ? Math.max(0.15, Math.min(1, v.gain)) : 1;
      out.push({ begin, end, midi, sound, part, lane, color, gain, hap });
    }
    return out;
  }

  private fitRange(notes: NoteEvent[]) {
    let min = Infinity;
    let max = -Infinity;
    for (const n of notes) {
      if (n.midi === null) continue;
      min = Math.min(min, n.midi);
      max = Math.max(max, n.midi);
    }
    if (min === Infinity) return;
    let tlo = Math.floor(min) - 2;
    let thi = Math.ceil(max) + 2;
    const short = this.opts.minSemitones - (thi - tlo);
    if (short > 0) {
      tlo -= Math.floor(short / 2);
      thi += Math.ceil(short / 2);
    }
    const ease = (cur: number, target: number, expanding: boolean) => cur + (target - cur) * (expanding ? 0.25 : 0.03);
    this.lo = ease(this.lo, tlo, tlo < this.lo);
    this.hi = ease(this.hi, thi, thi > this.hi);
  }

  /**
   * Draws one frame in the context's current units (CSS pixels if the caller
   * scaled for devicePixelRatio). `haps` should cover [t - cyclesBefore, t + cyclesAfter].
   */
  render(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, haps: HapLike[], message?: string) {
    const { opts } = this;
    const notes = this.collect(haps);
    this.fitRange(notes);

    for (const n of notes) {
      if (n.midi !== null || this.drumLanes.some((l) => l.id === n.lane)) continue;
      this.drumLanes.push({ id: n.lane, sound: n.sound, part: n.part });
      this.drumLanes.sort((a, b) => (a.part?.order === b.part?.order ? 0 : (a.part?.order ?? 0) - (b.part?.order ?? 0)));
    }
    const visibleDrums = this.drumLanes.filter((l) => notes.some((n) => n.midi === null && n.lane === l.id));
    const hasPitched = notes.some((n) => n.midi !== null);

    const kw = opts.keyboardWidth;
    const rollW = W - kw;
    const span = opts.cyclesBefore + opts.cyclesAfter;
    const playX = kw + (opts.cyclesBefore / span) * rollW;
    const xOf = (c: number) => playX + ((c - t) / span) * rollW;

    let drumH = 0;
    if (visibleDrums.length) {
      drumH = hasPitched
        ? Math.min(visibleDrums.length * opts.drumLaneHeight, H * opts.maxDrumFraction)
        : H;
    }
    const pitchH = H - drumH;
    const semis = this.hi - this.lo;
    const rowH = pitchH / semis;
    const yOf = (midi: number) => pitchH - (midi - this.lo + 1) * rowH;

    if (opts.background !== 'transparent') {
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, W, H);
    }

    if (pitchH > 0) {
      for (let m = Math.floor(this.lo); m <= Math.ceil(this.hi); m++) {
        const y = yOf(m);
        if (isBlackKey(m)) {
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(kw, y, rollW, rowH);
        }
        if (((m % 12) + 12) % 12 === 0) {
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(kw, y + rowH - 1, rollW, 1);
        }
      }
    }

    for (let c = Math.floor((t - opts.cyclesBefore) * 4) / 4; c <= t + opts.cyclesAfter; c += 0.25) {
      const x = xOf(c);
      if (x < kw || c < 0) continue;
      const bar = Math.abs(c - Math.round(c)) < 1e-6;
      ctx.fillStyle = bar ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(Math.round(x), 0, 1, H);
      if (bar) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(String(Math.round(c)), x + 3, 11);
      }
    }

    const laneH = visibleDrums.length ? drumH / visibleDrums.length : 0;
    if (drumH > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(kw, pitchH, rollW, drumH);
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(kw, pitchH, rollW, 1);
    }

    const activeKeys = new Map<number, string>();
    const activeDrums = new Set<string>();
    const laneColor = new Map<string, string>();
    for (const n of notes) if (n.midi === null && !laneColor.has(n.lane)) laneColor.set(n.lane, n.color);

    ctx.save();
    ctx.beginPath();
    ctx.rect(kw, 0, rollW, H);
    ctx.clip();
    for (const n of notes) {
      const x0 = xOf(n.begin);
      const x1 = xOf(n.end);
      if (x1 < kw || x0 > W) continue;
      const w = Math.max(2, x1 - x0 - 1);
      let y: number;
      let h: number;
      if (n.midi !== null) {
        y = yOf(n.midi) + 1;
        h = Math.max(2, rowH - 2);
      } else {
        const lane = visibleDrums.findIndex((l) => l.id === n.lane);
        y = pitchH + lane * laneH + 3;
        h = Math.max(2, laneH - 6);
      }
      const active = n.begin <= t && t < n.end;
      const future = n.begin > t;
      const em = opts.emphasisOf?.(n.hap) ?? null;
      ctx.globalAlpha = (future ? 0.3 : active ? 1 : 0.75) * n.gain * (em === 'dim' ? 0.14 : 1);
      ctx.fillStyle = n.color;
      if (active) {
        if (em !== 'dim') {
          ctx.shadowColor = n.color;
          ctx.shadowBlur = 14;
        }
        if (n.midi !== null) activeKeys.set(Math.round(n.midi), n.color);
        else activeDrums.add(n.lane);
      }
      roundRect(ctx, x0, y, w, h, Math.min(3, h / 2));
      ctx.fill();
      ctx.shadowBlur = 0;
      if (em === 'focus') {
        const flare = Math.max(0, 1 - (opts.focusAge?.() ?? 9) / 0.8);
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#fff';
        ctx.shadowColor = '#fff';
        ctx.shadowBlur = 6 + 22 * flare;
        ctx.lineWidth = 1.5 + 2 * flare;
        ctx.stroke();
        ctx.restore();
      }
      opts.onNoteDrawn?.(n.hap, x0, y, w, h);
      if (active) {
        ctx.globalAlpha = em === 'dim' ? 0.07 : 0.5;
        ctx.fillStyle = '#fff';
        const p = Math.min(1, (t - n.begin) / (n.end - n.begin));
        ctx.fillRect(x0, y, Math.max(1, w * p), Math.max(1, h * 0.25));
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    this.drawKeyboard(ctx, pitchH, rowH, yOf, activeKeys);
    visibleDrums.forEach(({ id, sound, part }, i) => {
      const y = pitchH + i * laneH;
      const on = activeDrums.has(id);
      ctx.fillStyle = on ? laneColor.get(id) ?? this.colorFor(sound) : '#1d1f2a';
      ctx.fillRect(0, y, kw - 1, laneH - 1);
      ctx.fillStyle = on ? '#000' : '#aaa';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(sound.slice(0, 6), 6, y + laneH / 2 + 3);
      if (part) {
        ctx.fillStyle = part.color;
        ctx.fillRect(0, y, 3, laneH - 1);
      }
    });

    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = 8;
    ctx.fillRect(Math.round(playX) - 1, 0, 2, H);
    ctx.shadowBlur = 0;

    this.drawLegend(ctx, W, notes);

    if (message) {
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(message, kw + rollW / 2, H / 2);
      ctx.textAlign = 'start';
    }
  }

  private drawKeyboard(ctx: CanvasRenderingContext2D, pitchH: number, rowH: number, yOf: (m: number) => number, active: Map<number, string>) {
    const kw = this.opts.keyboardWidth;
    if (pitchH <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, kw, pitchH);
    ctx.clip();
    ctx.fillStyle = '#e9e9ef';
    ctx.fillRect(0, 0, kw, pitchH);
    for (let m = Math.floor(this.lo) - 1; m <= Math.ceil(this.hi) + 1; m++) {
      const y = yOf(m);
      const black = isBlackKey(m);
      const on = active.get(m);
      if (black) {
        ctx.fillStyle = on ?? '#22232b';
        ctx.fillRect(0, y, kw * 0.62, rowH);
      } else {
        if (on) {
          ctx.fillStyle = on;
          ctx.fillRect(0, y, kw, rowH);
        }
        ctx.fillStyle = 'rgba(0,0,0,0.15)';
        ctx.fillRect(0, y + rowH - 0.5, kw, 0.5);
      }
      if (((m % 12) + 12) % 12 === 0 && rowH >= 7) {
        ctx.fillStyle = '#555';
        ctx.font = `${Math.min(10, rowH)}px ui-monospace, monospace`;
        ctx.fillText(midiToName(m), kw - 22, y + rowH - 2);
      }
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(kw - 1, 0, 1, pitchH);
  }

  private drawLegend(ctx: CanvasRenderingContext2D, W: number, notes: NoteEvent[]) {
    const parts = new Map<string, { name: string; color: string; order: number }>();
    for (const { part, sound, color } of notes) {
      const id = part?.id ?? sound;
      if (!parts.has(id)) parts.set(id, part ?? { name: sound, color, order: 0 });
    }
    const shown = [...parts.values()].sort((a, b) => (a.order === b.order ? 0 : a.order - b.order));
    ctx.font = '11px system-ui, sans-serif';
    let x = W - 8;
    for (const { name, color } of shown.reverse()) {
      const tw = ctx.measureText(name).width;
      x -= tw + 22;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      roundRect(ctx, x, 6, tw + 18, 18, 9);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + 9, 15, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ddd';
      ctx.fillText(name, x + 16, 19);
    }
  }
}

/** Standalone piano roll that owns a canvas and redraws every animation frame. */
export class PianoRoll {
  readonly renderer: PianoRollRenderer;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private lastTime = 0;
  private resizeObserver?: ResizeObserver;
  private width = 0;
  private height = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private source: PianoRollSource,
    options: Partial<PianoRollOptions> = {},
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PianoRoll: 2D canvas context unavailable');
    this.ctx = ctx;
    this.renderer = new PianoRollRenderer(options);
    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    }
  }

  setOptions(options: Partial<PianoRollOptions>) {
    this.renderer.setOptions(options);
  }

  start() {
    if (this.raf) return;
    const loop = () => {
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  destroy() {
    this.stop();
    this.resizeObserver?.disconnect();
  }

  draw() {
    const t = this.currentTime();
    const pat = this.source.pattern();
    const { cyclesBefore, cyclesAfter } = this.renderer.options;
    let haps: HapLike[] = [];
    if (pat) {
      try {
        haps = pat.queryArc(t - cyclesBefore, t + cyclesAfter);
      } catch {
        haps = [];
      }
    }
    this.renderer.render(this.ctx, this.width, this.height, t, haps, pat ? undefined : 'Play a pattern to see its notes');
  }

  private resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private currentTime(): number {
    const playing = this.source.isPlaying ? this.source.isPlaying() : true;
    if (playing) {
      const t = this.source.now();
      if (Number.isFinite(t) && (t !== 0 || this.lastTime === 0)) this.lastTime = t;
    }
    return this.lastTime;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export interface StrudelReplLike {
  scheduler: { now(): number; pattern?: PatternLike; started?: boolean };
}

export function strudelSource(repl: StrudelReplLike): PianoRollSource {
  return {
    now: () => repl.scheduler.now(),
    pattern: () => repl.scheduler.pattern,
    isPlaying: () => repl.scheduler.started !== false,
  };
}
