import { parseLayers, layerAt, type Layer } from './parseLayers';
import { hexToHsl, otherTrack, trackColor, TrackList, type Track } from './tracks';

/*
 * Minimal shapes of the Strudel objects the panel touches. Typed loosely on
 * purpose so this module has no runtime dependency on Strudel itself.
 */
type Num = number | { valueOf(): number };
export interface HapLike {
  whole?: { begin: Num; end: Num };
  value: unknown;
  /** `layer` is put there by tagLabels. */
  context?: { locations?: { start: number; end: number }[]; layer?: Layer };
  hasOnset(): boolean;
}
export interface PatternLike {
  queryArc(begin: number, end: number): HapLike[];
  filterHaps(fn: (hap: HapLike) => boolean): PatternLike;
}

export interface LayerPanelOptions {
  /** Current position in cycles while playing, or null when stopped. */
  getTime: () => number | null;
  /** Called when the user clicks a layer's name, e.g. to select its code in the editor. */
  onSelectLayer?: (layer: Layer) => void;
  /** Called after mute/solo changes, e.g. to drop already-drawn future events of silenced parts. */
  onAudibilityChange?: () => void;
  /** Show a full row per layer, not just a chip with its name, mute and solo. Remembered once the user picks. */
  startOpen?: boolean;
  /** How many past cycles the history strip shows. */
  historyCycles?: number;
}

const STORAGE = 'smm:layers';

/** Events that carry no mini-notation location can't be traced to a layer; they go here. */
const OTHER_KEY = '__other__';

interface Row {
  key: string;
  layer: Layer | null;
  color: string;
  el: HTMLElement;
  nameEl: HTMLElement;
  muteBtn: HTMLButtonElement;
  soloBtn: HTMLButtonElement;
  meterFill: HTMLElement;
  rateEl: HTMLElement;
  canvas: HTMLCanvasElement;
  level: number;
  /** Onsets in the current cycle, as [begin, end] fractions of the cycle. */
  cycleEvents: [number, number][];
  /** Event counts of past cycles, oldest first. */
  history: number[];
  /** What the strip last showed, so an unchanged one isn't drawn again. */
  drawn: string;
}

interface Onset {
  key: string;
  at: number;
  level: number;
}

export class LayerPanel {
  readonly root: HTMLElement;
  private opts: Required<Omit<LayerPanelOptions, 'startOpen' | 'onSelectLayer' | 'onAudibilityChange'>> & Pick<LayerPanelOptions, 'onSelectLayer' | 'onAudibilityChange'>;
  private layers: Layer[] = [];
  private pendingLayers: Layer[] | null = null;
  private trackList = new TrackList();
  private tracks: Track[] = [];
  private trackOfLayer = new WeakMap<Layer, Track>();
  /** The track of each event seen, so that notes of the previous run keep theirs after the layers change. */
  private trackOfHap = new WeakMap<object, Track | null>();
  private planned: { code: string; layers: Layer[]; tracks: Track[] } | null = null;
  private raw: PatternLike | null = null;
  private muted = new Set<string>();
  private soloed = new Set<string>();
  /** Layers kept quiet for a moment, whatever their mute and solo buttons say. */
  private hushed: ReadonlySet<string> = new Set();
  private rows: Row[] = [];
  private listEl: HTMLElement;
  private emptyEl: HTMLElement;
  private clearBtn: HTMLButtonElement;
  private sawOther = false;
  private tweakedKey: string | null = null;
  private lastTime: number | null = null;
  private lastFrame = 0;
  private currentCycle: number | null = null;
  private raf = 0;
  /** The current cycle's onsets, looked up once per cycle instead of querying the song every frame. */
  private onsets: Onset[] = [];
  /** Strip sizes, watched instead of read: reading them while drawing makes the browser redo its layout. */
  private stripSize = new WeakMap<Element, { width: number; height: number }>();
  private stripSizes = new ResizeObserver((entries) => {
    for (const e of entries) this.stripSize.set(e.target, e.contentRect);
  });

  constructor(container: HTMLElement, options: LayerPanelOptions) {
    this.opts = { historyCycles: 16, ...options };
    this.root = document.createElement('section');
    this.root.className = 'layer-panel';
    this.root.innerHTML = `
      <header class="layer-panel__header">
        <h2><button type="button" class="layer-panel__toggle"></button></h2>
        <button type="button" class="layer-panel__clear" hidden>Unmute all</button>
      </header>
      <ol class="layer-panel__list"></ol>
      <p class="layer-panel__empty">Press Play, and each part of your song shows up here to mute or hear alone.</p>`;
    this.listEl = this.root.querySelector('.layer-panel__list')!;
    this.emptyEl = this.root.querySelector('.layer-panel__empty')!;
    this.clearBtn = this.root.querySelector('.layer-panel__clear')!;
    this.clearBtn.addEventListener('click', () => {
      this.muted.clear();
      this.soloed.clear();
      this.refreshButtons();
      this.opts.onAudibilityChange?.();
    });
    const saved = localStorage.getItem(STORAGE);
    this.setOpen(saved ? saved === 'open' : (options.startOpen ?? true));
    this.root.querySelector('.layer-panel__toggle')!.addEventListener('click', () => {
      const open = this.root.classList.contains('is-compact');
      this.setOpen(open);
      localStorage.setItem(STORAGE, open ? 'open' : 'closed');
    });
    container.appendChild(this.root);
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  private setOpen(open: boolean): void {
    this.root.classList.toggle('is-compact', !open);
    const toggle = this.root.querySelector<HTMLButtonElement>('.layer-panel__toggle')!;
    toggle.textContent = `${open ? '▾' : '▸'} Layers`;
    toggle.title = open ? 'Show only names, mute and solo' : 'Show what every layer plays';
    toggle.setAttribute('aria-expanded', String(open));
  }

  /**
   * Repl hooks. Spread into the StrudelMirror / repl options, or call them from
   * your own hooks: `beforeEval` reads the code about to run, `editPattern`
   * wraps the evaluated pattern so mute/solo apply live without re-evaluating.
   */
  get hooks() {
    return {
      beforeEval: ({ code }: { code: string }) => this.prepare(code),
      editPattern: (pattern: PatternLike) => this.editPattern(pattern),
    };
  }

  /** Parse the code that is about to be evaluated. Layers only switch once evaluation succeeds. */
  prepare(code: string): void {
    this.pendingLayers = parseLayers(code).layers;
  }

  /**
   * Tags the events of each labelled block with its layer, so that they can be
   * traced even if the block has no string of its own, as in `$: riff.fast(2)`.
   * Call it in beforeEval, after `prepare`, with Strudel's Pattern.prototype.
   */
  tagLabels(proto: { p: (id: unknown) => unknown }): void {
    const waiting = (this.pendingLayers ?? []).filter((l) => l.label);
    const register = proto.p;
    proto.p = function (this: any, id: unknown) {
      const i = waiting.findIndex((l) => l.label === id);
      if (i === -1) return register.call(this, id);
      const [layer] = waiting.splice(i, 1);
      return register.call(this.withHap((hap: any) => hap.withContext((c: object) => ({ ...c, layer }))), id);
    };
  }

  /** `preview` is the new pattern's first events, to find colours the code sets itself. */
  editPattern(pattern: PatternLike, preview: HapLike[] = []): PatternLike {
    if (this.pendingLayers) {
      this.layers = this.pendingLayers;
      this.pendingLayers = null;
      this.planned = null;
      const fixed = this.fixedColors(preview);
      this.tracks = this.trackList.update(this.layers, fixed, looksLike(fixed));
      this.layers.forEach((l, i) => this.trackOfLayer.set(l, this.tracks[i]));
      this.sawOther = false;
      this.rebuildRows();
    }
    this.raw = pattern;
    this.currentCycle = null;
    return pattern.filterHaps((hap) => {
      this.trackOf(hap);
      return this.isAudible(this.keyOf(this.layerIndexOf(hap)));
    });
  }

  /** Index into the current layers for a hap, or -1 when it can't be traced. */
  layerIndexOf(hap: HapLike): number {
    const tagged = hap.context?.layer;
    if (tagged) {
      // An event of the previous run belongs to the layer that carried on from its own.
      const i = this.layers.indexOf(tagged);
      return i === -1 ? this.tracks.indexOf(this.trackOfLayer.get(tagged)!) : i;
    }
    const locs = hap.context?.locations;
    if (locs) {
      for (const loc of locs) {
        const i = layerAt(this.layers, loc.start);
        if (i !== -1) return i;
      }
    }
    return -1;
  }

  /** The lane and colour of an event: its layer's, or null when the code has no layers. */
  trackOf(hap: HapLike): Track | null {
    let track = this.trackOfHap.get(hap);
    if (track === undefined) {
      const tagged = hap.context?.layer;
      const i = tagged ? -1 : this.layerIndexOf(hap);
      track = (tagged && this.trackOfLayer.get(tagged)) ?? this.tracks[i] ?? (this.layers.length ? otherTrack : null);
      this.trackOfHap.set(hap, track);
    }
    return track;
  }

  /** Colour of the labelled block an event came from; undefined when it wasn't tagged with one. */
  blockColor(hap: HapLike): string | undefined {
    const track = hap.context?.layer && this.trackOf(hap);
    return track ? trackColor(track) : undefined;
  }

  /** The track that the layer at this place in the code has, or will have once the code is run. */
  trackAt(code: string, offset: number): Track | null {
    if (this.planned?.code !== code) {
      const { layers } = parseLayers(code);
      const tracks = this.trackList.plan(layers);
      // Colours written in the code are only known from running it; unchanged layers keep theirs.
      for (const t of tracks) t.fixed = this.tracks.find((now) => now.id === t.id && now.text === t.text)?.fixed;
      this.planned = { code, layers, tracks };
    }
    return this.planned.tracks[layerAt(this.planned.layers, offset)] ?? null;
  }

  /** The current layers' tracks, in code order. */
  getTracks(): readonly Track[] {
    return this.tracks;
  }

  getLayers(): readonly Layer[] {
    return this.layers;
  }

  isAudible(key: string): boolean {
    if (this.hushed.has(key)) return false;
    if (this.soloed.size) return this.soloed.has(key);
    return !this.muted.has(key);
  }

  /** Keeps these layers quiet until the returned function is called, without touching mute and solo. */
  hush(keys: string[]): () => void {
    const mine = new Set(keys);
    const set = (hushed: ReadonlySet<string>) => {
      this.hushed = hushed;
      this.refreshButtons();
      this.opts.onAudibilityChange?.();
    };
    set(mine);
    return () => {
      if (this.hushed === mine) set(new Set());
    };
  }

  toggleMute(key: string): void {
    if (this.muted.has(key)) this.muted.delete(key);
    else this.muted.add(key);
    this.refreshButtons();
    this.opts.onAudibilityChange?.();
  }

  toggleSolo(key: string): void {
    if (this.soloed.has(key)) this.soloed.delete(key);
    else this.soloed.add(key);
    this.refreshButtons();
    this.opts.onAudibilityChange?.();
  }

  /** Mark the layer whose numbers are being dragged in the editor (null to clear). */
  setTweaked(key: string | null): void {
    this.tweakedKey = key;
    for (const r of this.rows) r.el.classList.toggle('is-tweaked', r.key === key);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.stripSizes.disconnect();
    this.root.remove();
  }

  private keyOf(index: number): string {
    return index === -1 ? OTHER_KEY : this.layers[index].key;
  }

  /** For each layer, the .color() that all of its notes share, if any. */
  private fixedColors(preview: HapLike[]): (string | undefined)[] {
    const colors = this.layers.map(() => new Set<unknown>());
    for (const hap of preview) colors[this.layerIndexOf(hap)]?.add((hap.value as { color?: unknown } | null)?.color);
    return colors.map((set) => {
      const [only] = set;
      return set.size === 1 && typeof only === 'string' ? only : undefined;
    });
  }

  private rebuildRows(): void {
    const keys = new Set(this.layers.map((l) => l.key));
    keys.add(OTHER_KEY);
    // Forget mute/solo for layers that no longer exist.
    for (const k of [...this.muted]) if (!keys.has(k)) this.muted.delete(k);
    for (const k of [...this.soloed]) if (!keys.has(k)) this.soloed.delete(k);
    const old = new Map(this.rows.map((r) => [r.key, r]));
    this.listEl.textContent = '';
    this.stripSizes.disconnect();
    this.rows = this.layers.map((layer, i) => this.makeRow(layer.key, layer, trackColor(this.tracks[i]), old.get(layer.key)));
    if (this.layers.length) this.rows.push(this.makeRow(OTHER_KEY, null, trackColor(otherTrack), old.get(OTHER_KEY)));
    for (const r of this.rows) {
      this.listEl.appendChild(r.el);
      this.stripSizes.observe(r.canvas);
    }
    this.emptyEl.hidden = this.layers.length > 0;
    this.refreshButtons();
  }

  private makeRow(key: string, layer: Layer | null, color: string, prev?: Row): Row {
    const el = document.createElement('li');
    el.className = 'layer-panel__row';
    el.classList.toggle('is-tweaked', key === this.tweakedKey);
    el.style.setProperty('--layer-color', color);
    el.innerHTML = `
      <span class="layer-panel__swatch"></span>
      <span class="layer-panel__name"></span>
      <button type="button" class="layer-panel__btn layer-panel__mute" title="Mute">M</button>
      <button type="button" class="layer-panel__btn layer-panel__solo" title="Solo">S</button>
      <span class="layer-panel__meter"><span class="layer-panel__meter-fill"></span></span>
      <canvas class="layer-panel__strip"></canvas>
      <span class="layer-panel__rate"></span>`;
    const nameEl = el.querySelector<HTMLElement>('.layer-panel__name')!;
    if (layer) {
      nameEl.textContent = layer.name;
      nameEl.title = (layer.nameGuessed ? 'Name guessed from the code\n\n' : '') + layer.text;
      nameEl.classList.toggle('is-guessed', layer.nameGuessed);
      nameEl.addEventListener('click', () => this.opts.onSelectLayer?.(layer));
      if (layer.mutedInCode) {
        el.classList.add('is-muted-in-code');
        el.title = 'Muted in the code with an underscore';
      }
    } else {
      nameEl.textContent = 'other';
      nameEl.title = 'Events with no mini-notation string, so they cannot be traced to a layer (e.g. note(60))';
      el.classList.add('is-other');
      el.hidden = !this.sawOther;
    }
    const muteBtn = el.querySelector<HTMLButtonElement>('.layer-panel__mute')!;
    const soloBtn = el.querySelector<HTMLButtonElement>('.layer-panel__solo')!;
    muteBtn.addEventListener('click', () => this.toggleMute(key));
    soloBtn.addEventListener('click', () => this.toggleSolo(key));
    return {
      key,
      layer,
      color,
      el,
      nameEl,
      muteBtn,
      soloBtn,
      meterFill: el.querySelector('.layer-panel__meter-fill')!,
      rateEl: el.querySelector('.layer-panel__rate')!,
      canvas: el.querySelector('canvas')!,
      level: 0,
      cycleEvents: [],
      history: prev?.history ?? [],
      drawn: '',
    };
  }

  private refreshButtons(): void {
    for (const r of this.rows) {
      const muted = this.muted.has(r.key);
      const soloed = this.soloed.has(r.key);
      r.muteBtn.classList.toggle('is-on', muted);
      r.soloBtn.classList.toggle('is-on', soloed);
      r.muteBtn.setAttribute('aria-pressed', String(muted));
      r.soloBtn.setAttribute('aria-pressed', String(soloed));
      r.el.classList.toggle('is-silenced', !this.isAudible(r.key) || !!r.layer?.mutedInCode);
    }
    this.clearBtn.hidden = !this.muted.size && !this.soloed.size;
  }

  private query(begin: number, end: number): HapLike[] {
    if (!this.raw || end <= begin) return [];
    try {
      return this.raw.queryArc(begin, end).filter((h) => h.whole && h.hasOnset());
    } catch {
      return [];
    }
  }

  private markOther(): void {
    if (this.sawOther) return;
    this.sawOther = true;
    const row = this.rows.find((r) => r.key === OTHER_KEY);
    if (row) row.el.hidden = false;
  }

  /** Called when playback enters a new cycle: snapshot that cycle's events per layer. */
  private enterCycle(cycle: number): void {
    const prevCycle = this.currentCycle;
    this.currentCycle = cycle;
    const counts = new Map<string, number>();
    const events = new Map<string, [number, number][]>();
    this.onsets = [];
    for (const hap of this.query(cycle, cycle + 1)) {
      const key = this.keyOf(this.layerIndexOf(hap));
      if (key === OTHER_KEY) this.markOther();
      const b = Number(hap.whole!.begin) - cycle;
      const e = Number(hap.whole!.end) - cycle;
      if (b < 0) continue;
      const v = hap.value as { gain?: unknown; velocity?: unknown } | null;
      const gain = typeof v === 'object' && v && typeof v.gain === 'number' ? v.gain : 1;
      const vel = typeof v === 'object' && v && typeof v.velocity === 'number' ? v.velocity : 1;
      this.onsets.push({ key, at: cycle + b, level: Math.min(1, Math.max(0.35, gain * vel)) });
      counts.set(key, (counts.get(key) ?? 0) + 1);
      let list = events.get(key);
      if (!list) events.set(key, (list = []));
      list.push([b, Math.min(1, e)]);
    }
    const max = this.opts.historyCycles;
    for (const r of this.rows) {
      r.cycleEvents = events.get(r.key) ?? [];
      // Only extend history when moving forward one cycle; jumps restart it.
      if (prevCycle !== null && cycle !== prevCycle + 1) r.history = [];
      r.history.push(counts.get(r.key) ?? 0);
      if (r.history.length > max) r.history.splice(0, r.history.length - max);
      r.rateEl.textContent = r.cycleEvents.length ? `${r.cycleEvents.length}/cyc` : '–';
      r.el.classList.toggle('is-resting', r.cycleEvents.length === 0);
    }
  }

  /** Raise the meters of layers with an onset since the last frame. */
  private pulse(t: number): void {
    const from = this.lastTime;
    if (from === null || t <= from || t - from >= 1) return;
    for (const { key, at, level } of this.onsets) {
      if (at < from || at >= t) continue;
      const row = this.rows.find((r) => r.key === key);
      if (row) row.level = Math.max(row.level, level);
    }
  }

  private loop(now: number): void {
    this.raf = requestAnimationFrame(this.loop);
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
    this.lastFrame = now;
    const t = this.raw ? this.opts.getTime() : null;
    const decay = Math.exp(-dt * 7);
    for (const r of this.rows) r.level *= decay;

    if (t === null || !Number.isFinite(t)) {
      this.lastTime = null;
    } else {
      const cycle = Math.floor(t);
      this.pulse(t);
      if (cycle !== this.currentCycle) {
        this.enterCycle(cycle);
        this.pulse(t);
      }
      this.lastTime = t;
    }

    const phase = t === null ? null : t - Math.floor(t);
    for (const r of this.rows) {
      if (r.el.hidden) continue;
      r.meterFill.style.transform = `scaleX(${r.level.toFixed(3)})`;
      this.drawStrip(r, phase);
    }
  }

  private drawStrip(r: Row, phase: number | null): void {
    const c = r.canvas;
    const dpr = window.devicePixelRatio || 1;
    const size = this.stripSize.get(c);
    const w = Math.round((size?.width ?? 0) * dpr);
    const h = Math.round((size?.height ?? 0) * dpr);
    if (!w || !h) return;
    if (phase === null) {
      const key = `${w} ${h} ${r.history} | ${r.cycleEvents}`;
      if (key === r.drawn) return;
      r.drawn = key;
    } else r.drawn = '';
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const histW = Math.round(w * 0.35);
    const gap = Math.round(6 * dpr);
    const cycW = w - histW - gap;

    // History: one bar per past cycle, height = events that cycle.
    const hist = r.history;
    const max = Math.max(1, ...hist);
    const slot = histW / this.opts.historyCycles;
    ctx.fillStyle = r.color;
    hist.forEach((count, i) => {
      const x = histW - (hist.length - i) * slot;
      const bh = count ? Math.max(2 * dpr, (count / max) * (h - 2 * dpr)) : 1 * dpr;
      ctx.globalAlpha = i === hist.length - 1 ? 0.9 : 0.45;
      ctx.fillRect(x + 1, h - bh, Math.max(1, slot - 2), bh);
    });

    // Current cycle: one block per event, lit once the playhead passes it.
    const x0 = histW + gap;
    ctx.globalAlpha = 0.12;
    ctx.fillRect(x0, 0, cycW, h);
    for (const [b, e] of r.cycleEvents) {
      ctx.globalAlpha = phase !== null && phase >= b ? 0.95 : 0.35;
      const x = x0 + b * cycW;
      ctx.fillRect(x, h * 0.15, Math.max(2 * dpr, (e - b) * cycW - dpr), h * 0.7);
    }
    if (phase !== null) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fillRect(x0 + phase * cycW, 0, dpr, h);
    }
    ctx.globalAlpha = 1;
  }
}

/** Tells which palette colours could be mistaken for one of these CSS colours. */
function looksLike(colors: (string | undefined)[]): (color: [number, number, number]) => boolean {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const hues: number[] = [];
  for (const c of colors) {
    if (!c) continue;
    // The canvas turns any colour it knows into #rrggbb.
    ctx.fillStyle = c;
    const css = String(ctx.fillStyle);
    const [h, s] = css.startsWith('#') ? hexToHsl(css) : [0, 0];
    if (s > 25) hues.push(h);
  }
  return ([h]) => hues.some((x) => Math.abs(((x - h + 540) % 360) - 180) < 20);
}
