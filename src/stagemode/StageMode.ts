import { calm } from '../access/motion';
import { HitList, StageHover, type CodeLink, type LinkHap } from '../codelink';
import { bindHarmonyButton, harmonyLegend, type Harmony } from '../harmony';
import { shortName, trackColor, type HapLike, type LayerPanel } from '../layers';
import { valueToMidi } from '../pianoroll/pitch';
import { isTouch } from '../touch';
import { roleOf, type Role, type RoleEvent } from './roles';
import type { EditorView } from '@codemirror/view';
import type { FilmSource } from '../record/VideoTake';
import { Cues } from './cues';
import { Film } from './Film';
import { NAME_SECONDS, Scene, type StageLayer, type StageNote } from './Scene';

/*
 * Stage mode: a fullscreen performance view. The editor stays live in a side
 * column while each layer of the code plays its own visual instrument. This
 * file is the frame around the picture: which layer plays what, the layer chips,
 * the controls, and entering and leaving. Scene.ts draws.
 */

export interface StageModeOptions {
  layers: LayerPanel;
  harmony: Harmony;
  link: CodeLink;
  cps: () => number;
  isPlaying: () => boolean;
  play: () => void;
  /** A shared song nobody has played yet must not start just by entering. */
  mustWaitForPlay: () => boolean;
  stop: () => void;
  colorOf: (hap: Hap) => string;
  soundOf: (hap: Hap) => string;
  labelOf: (hap: LinkHap) => string;
  /** The section of the song that is playing, if its code has sections. */
  section: (time: number) => { name: string; index: number } | null;
  /** The live editor, whose code goes into videos of the stage. */
  view: EditorView;
  /** Films the performance. What it does belongs to the recorder; the stage gives it a place. */
  recordButton: HTMLButtonElement;
  onExit: () => void;
  /** The app's status line, so errors stay visible while it is covered. */
  statusEl: HTMLElement;
}

/** What doesn't change about an event, looked up once. */
interface NoteInfo {
  id: string;
  layer: string;
  role: Role;
  sound: string;
  midi: number | null;
  begin: number;
  end: number;
  gain: number;
  echo: StageNote['echo'];
}

interface Chip {
  key: string;
  /** The layer's colour; events outside the layers bring their own. */
  color?: string;
  el: HTMLButtonElement;
}

const STORAGE_CODE = 'smm:stage-code';
const OTHER = '__other__';
/** Backing store limit; past this, big screens get slightly softer instead of slower. */
const MAX_PIXELS = 2_600_000;
const IDLE_MS = 3500;

const ROLE_TEXT: Record<Role, { icon: string; what: string }> = {
  drums: { icon: '◉', what: 'the eclipse' },
  bass: { icon: '▲', what: 'the floor' },
  chords: { icon: '≋', what: 'the sky' },
  melody: { icon: '✦', what: 'the stars' },
  texture: { icon: '⁘', what: 'the dust' },
};

export class StageMode implements FilmSource {
  private root = document.createElement('div');
  private canvas = document.createElement('canvas');
  private chipsEl = document.createElement('div');
  private hintEl = document.createElement('div');
  private errorEl = document.createElement('div');
  private playBtn: HTMLButtonElement;
  private codeBtn: HTMLButtonElement;
  private hits = new HitList();
  private hover: StageHover;
  private scene: Scene;
  private open = false;
  private film: Film | null = null;
  private wakeLock: Promise<WakeLockSentinel | null> | null = null;
  private raf = 0;
  private lastFrame = 0;
  private frameCost = 16;
  private quality = 1;
  private idleTimer = 0;
  private codeShown = localStorage.getItem(STORAGE_CODE) !== '0';

  private haps: Hap[] = [];
  private time = 0;
  private info = new WeakMap<Hap, NoteInfo>();
  private roleByLayer = new Map<string, Role>();
  private presence = new Map<string, number>();
  private cues = new Cues();
  /** The notes last seen of each layer, so that a muted one can fade instead of vanish. */
  private last = new Map<string, StageNote[]>();
  private section: { name: string; index: number; since: number } | null = null;
  private wasPlaying = false;
  private roles: Record<Role, number> = { drums: 0, bass: 0, chords: 0, melody: 0, texture: 0 };
  private chips: Chip[] = [];
  private pointedLayer: string | null = null;
  private calm = calm;
  private opener: HTMLElement | null = null;

  constructor(private opts: StageModeOptions) {
    this.root.className = 'stage-mode';
    this.root.hidden = true;
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Stage');
    this.root.tabIndex = -1;
    this.canvas.className = 'stage-mode-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'The song, drawn as it plays');
    this.chipsEl.className = 'sm-chips';
    this.hintEl.className = 'sm-hint';
    this.errorEl.className = 'sm-error';
    this.errorEl.setAttribute('role', 'alert');

    const bar = document.createElement('div');
    bar.className = 'sm-bar';
    this.playBtn = button('▶ Play', 'Play or update (Ctrl+Enter)', () => opts.play());
    const stopBtn = button('■ Stop', 'Stop (Ctrl+.)', () => opts.stop());
    const harmonyBtn = button('Harmony colors', '', () => {});
    harmonyBtn.classList.add('harmony-toggle');
    bindHarmonyButton(harmonyBtn, opts.harmony);
    this.codeBtn = button('Hide code', 'Show or hide the code column', () => this.showCode(!this.codeShown));
    const exitBtn = button('✕ Leave stage', 'Back to the workspace (Esc)', () => this.exit());
    bar.append(this.playBtn, stopBtn, opts.recordButton, harmonyBtn, this.codeBtn, exitBtn);

    const foot = document.createElement('div');
    foot.className = 'sm-foot';
    foot.append(harmonyLegend(opts.harmony), this.chipsEl);
    this.root.append(this.canvas, this.hintEl, this.errorEl, bar, foot);
    document.body.append(this.root);

    this.scene = new Scene(this.canvas.getContext('2d', { alpha: false })!, this.hits);
    this.hover = new StageHover({
      canvas: this.canvas,
      container: this.root,
      hits: this.hits,
      link: opts.link,
      labelOf: opts.labelOf,
      colorOf: (hap) => opts.colorOf(hap as unknown as Hap),
    });

    window.addEventListener('keydown', (e) => this.onKey(e), true);
    document.addEventListener('fullscreenchange', () => {
      // the browser's own Esc leaves fullscreen without telling the page about the key
      if (!document.fullscreenElement && this.open) this.exit();
    });
    window.addEventListener('pointermove', () => this.open && this.wake());
    // The browser takes the lock back whenever the page is hidden.
    document.addEventListener('visibilitychange', () => this.open && !document.hidden && this.stayAwake());
    new ResizeObserver(() => this.resize()).observe(this.canvas);
  }

  get active(): boolean {
    return this.open;
  }

  enter() {
    if (this.open) return;
    this.open = true;
    this.opener = document.activeElement as HTMLElement | null;
    this.root.hidden = false;
    this.root.focus({ preventScroll: true });
    document.body.classList.add('stage-mode-on');
    this.showCode(this.codeShown);
    this.buildChips();
    this.wake();
    this.lastFrame = 0;
    this.cues.reset();
    this.section = null;
    this.frameCost = 16;
    this.quality = 1;
    this.resize();
    this.raf = requestAnimationFrame((t) => this.loop(t));
    this.stayAwake();
    // Some browsers (iPhones) have no fullscreen for pages; the view still fills the window.
    document.documentElement.requestFullscreen?.().catch(() => {});
    if (!this.opts.isPlaying() && !this.opts.mustWaitForPlay()) this.opts.play();
  }

  exit() {
    if (!this.open) return;
    this.open = false;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.idleTimer);
    this.opts.onExit();
    void this.wakeLock?.then((lock) => lock?.release().catch(() => {}));
    this.wakeLock = null;
    this.opts.link.setHover(null);
    this.root.hidden = true;
    this.root.classList.remove('is-idle');
    document.body.classList.remove('stage-mode-on', 'stage-mode-code');
    // The button is back on the page, unless it is in the More menu, which has closed.
    const back = [this.opener, document.getElementById('more')].find((b) => b?.offsetParent);
    back?.focus({ preventScroll: true });
    this.opener = null;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }

  /** A performance is watched, not touched, so keep a phone's screen from going dark. */
  private stayAwake() {
    this.wakeLock = navigator.wakeLock?.request('screen').catch(() => null) ?? null;
  }

  startFilm(short: number): HTMLCanvasElement {
    this.stopFilm();
    this.film = new Film(this.opts.view, this.opts.link, short);
    this.shoot(performance.now());
    return this.film.canvas;
  }

  stopFilm() {
    this.film?.close();
    this.film = null;
  }

  private shoot(now: number) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (w && h) this.film?.draw(this.canvas, { w, h, inset: this.inset() }, this.codeShown, now);
  }

  /** The spotlight banner, shared with the normal stage. */
  showFocus(label: string | null) {
    this.hover.showFocus(label);
  }

  /** Every frame while playing: the events around now, as the visuals get them. */
  feed(haps: Hap[], time: number) {
    this.haps = haps;
    this.time = time;
    // Remember which layer an event came from while the layer list still matches its code.
    for (const hap of haps) if (!this.info.has(hap)) this.info.set(hap, this.inspect(hap));
  }

  /** On each eval, once the layer panel knows the new layers: decide who plays what. */
  assignRoles(haps: Hap[]) {
    const events = new Map<string, RoleEvent[]>();
    for (const hap of haps) {
      if (!hap.whole) continue;
      const key = this.layerOf(hap);
      const list = events.get(key) ?? [];
      if (!events.has(key)) events.set(key, list);
      list.push({
        midi: this.midiOf(hap),
        begin: hap.whole.begin.valueOf(),
        end: hap.whole.end.valueOf(),
        sound: this.opts.soundOf(hap),
      });
    }
    this.roleByLayer.clear();
    for (const layer of this.opts.layers.getLayers()) {
      this.roleByLayer.set(layer.key, roleOf(layer.name, events.get(layer.key) ?? []));
      events.delete(layer.key);
    }
    for (const [key, list] of events) this.roleByLayer.set(key, roleOf('', list));
    if (this.open) this.buildChips();
  }

  // ---- events

  private midiOf(hap: Hap): number | null {
    return valueToMidi(hap.value);
  }

  /** Layer key of an event. Events no layer claims are grouped by their sound. */
  private layerOf(hap: Hap): string {
    const i = this.opts.layers.layerIndexOf(hap as unknown as HapLike);
    return i === -1 ? `${OTHER}:${this.opts.soundOf(hap)}` : this.opts.layers.getLayers()[i].key;
  }

  private inspect(hap: Hap): NoteInfo {
    const span = hap.whole ?? hap.part;
    const begin = span.begin.valueOf();
    const end = span.end.valueOf();
    const midi = this.midiOf(hap);
    const sound = this.opts.soundOf(hap);
    const layer = this.layerOf(hap);
    let role = this.roleByLayer.get(layer);
    // a part that was silent for the first bars gets its instrument when it first plays
    if (!role) this.roleByLayer.set(layer, (role = roleOf('', [{ midi, begin, end, sound }])));
    const gain = Number(hap.value?.gain ?? 1) * Number(hap.value?.velocity ?? 1);
    return {
      id: `${layer}|${begin}|${end}|${midi}|${sound}`,
      layer,
      role,
      sound,
      midi,
      begin,
      end,
      gain: Number.isFinite(gain) ? gain : 1,
      echo: echoOf(hap.value, this.opts.cps()),
    };
  }

  private notes(): StageNote[] {
    const seen = new Set<string>();
    const out: StageNote[] = [];
    for (const hap of this.haps) {
      const info = this.info.get(hap);
      if (!info || info.begin < 0 || seen.has(info.id)) continue;
      seen.add(info.id);
      const tone = this.opts.harmony.enabled ? this.opts.harmony.toneOf(hap)?.tone : undefined;
      out.push({
        ...info,
        hap: hap as unknown as LinkHap,
        color: this.opts.colorOf(hap),
        tense: tone === 'tense',
        home: tone === 'home',
      });
    }
    return out;
  }

  private audible(key: string): boolean {
    const { layers } = this.opts;
    if (key.startsWith(OTHER)) return layers.isAudible(OTHER);
    const layer = layers.getLayers().find((l) => l.key === key);
    return !!layer && !layer.mutedInCode && layers.isAudible(key);
  }

  // ---- drawing

  private loop(now: number) {
    if (!this.open) return;
    this.raf = requestAnimationFrame((t) => this.loop(t));
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = now;
    this.keepSmooth(dt * 1000);

    const playing = this.opts.isPlaying();
    const clock = now / 1000;
    if (playing && !this.wasPlaying) {
      // A new performance: its first layers get their entrance too.
      this.cues.reset();
      this.section = null;
    }
    this.wasPlaying = playing;
    let notes = this.notes();
    const layers = this.follow(notes, playing, dt, clock);
    notes = this.withFading(notes);
    this.scene.draw({
      notes,
      time: this.time,
      cps: Math.max(0.05, this.opts.cps()),
      clock,
      presence: this.presence,
      layers,
      section: this.section && { name: this.section.name, age: clock - this.section.since },
      roles: this.roles,
      emphasis: (n) => {
        if (this.pointedLayer !== null) return n.layer === this.pointedLayer ? null : 'dim';
        return this.opts.link.emphasis(n.hap);
      },
      inset: this.inset(),
      calm: this.calm.matches,
    });
    if (this.film) this.shoot(now);
    this.updateChips(notes, playing);
  }

  /** Notice what enters and leaves, and ease layers and instruments in and out along with it. */
  private follow(notes: StageNote[], playing: boolean, dt: number, clock: number): StageLayer[] {
    const byLayer = new Map<string, StageNote[]>();
    for (const n of notes) {
      const list = byLayer.get(n.layer);
      if (list) list.push(n);
      else byLayer.set(n.layer, [n]);
    }
    if (playing) {
      this.cues.update([...byLayer].map(([key, list]) => ({ key, audible: this.audible(key), notes: list })), this.time, clock);
      const at = this.opts.section(this.time);
      // The section a performance starts in is named too, but not one that was already going.
      if (!at) this.section = null;
      else if (!this.section) this.section = { ...at, since: this.time < 0.5 ? clock : -Infinity };
      else if (at.index !== this.section.index) this.section = { ...at, since: clock };
    }

    const target: Record<Role, number> = { drums: 0, bass: 0, chords: 0, melody: 0, texture: 0 };
    const out: StageLayer[] = [];
    const tracks = this.opts.layers.getTracks();
    const order = this.opts.layers.getLayers();
    for (const key of new Set([...this.presence.keys(), ...byLayer.keys()])) {
      const cue = this.cues.get(key);
      // Until it enters, a layer is only a hint of itself.
      const on = !playing || !cue ? 0 : cue.here ? 1 : cue.coming && 0.3 + 0.3 * cue.coming;
      const was = this.presence.get(key) ?? 0;
      const next = was + (on - was) * (1 - Math.exp(-dt * (on > was ? 7 : 3)));
      const age = cue?.since == null ? Infinity : clock - cue.since;
      // Its name stays a little longer than its picture.
      if (!on && next < 0.003 && !(age < NAME_SECONDS)) {
        this.presence.delete(key);
        this.last.delete(key);
      } else this.presence.set(key, next);
      const role = this.roleByLayer.get(key);
      if (!role) continue;
      target[role] = Math.max(target[role], on);
      const i = order.findIndex((l) => l.key === key);
      out.push({
        key,
        name: i === -1 ? key.slice(OTHER.length + 1) : tracks[i] ? shortName(tracks[i]) : order[i].name,
        role,
        color: tracks[i] ? trackColor(tracks[i]) : (byLayer.get(key)?.[0].color ?? '#9fa6d8'),
        presence: next,
        coming: cue?.coming ?? 0,
        entered: cue?.here ? age : Infinity,
        left: cue && !cue.here ? age : Infinity,
      });
    }
    for (const role of Object.keys(target) as Role[]) {
      this.roles[role] += (target[role] - this.roles[role]) * (1 - Math.exp(-dt * (target[role] > this.roles[role] ? 5 : 2)));
    }
    for (const [key, list] of byLayer) this.last.set(key, list);
    return out;
  }

  /** Muting removes a layer's events at once. Keep drawing its last ones for as long as it fades. */
  private withFading(notes: StageNote[]): StageNote[] {
    const now = new Set(notes.map((n) => n.layer));
    const fading = [...this.last].filter(([key]) => !now.has(key) && this.presence.has(key));
    // What was still to come from it isn't coming any more.
    return notes.concat(...fading.map(([, list]) => list.filter((n) => n.begin <= this.time)));
  }

  /** Trade sharpness for speed on slow machines. */
  private keepSmooth(ms: number) {
    this.frameCost += (ms - this.frameCost) * 0.04;
    if (this.frameCost > 26 && this.quality > 0.45) {
      this.quality *= 0.8;
      this.frameCost = 16;
      this.resize();
    }
  }

  private resize() {
    if (!this.open) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * h))) * this.quality;
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (this.canvas.width === cw && this.canvas.height === ch) return;
    this.canvas.width = cw;
    this.canvas.height = ch;
  }

  /** Width of the code column when it sits beside the scene (on phones it goes below). */
  private inset(): number {
    if (!this.codeShown || matchMedia('(max-width: 760px)').matches) return 0;
    return document.querySelector('.editor-pane')?.getBoundingClientRect().width ?? 0;
  }

  // ---- chips: one per layer, naming its instrument

  private buildChips() {
    const { layers } = this.opts;
    const rows = layers.getLayers().map((l, i) => ({
      key: l.key,
      name: l.name,
      locked: l.mutedInCode,
      color: trackColor(layers.getTracks()[i]) as string | undefined,
    }));
    for (const key of this.roleByLayer.keys()) {
      if (key.startsWith(OTHER)) rows.push({ key, name: key.slice(OTHER.length + 1), locked: false, color: undefined });
    }
    this.pointedLayer = null;
    this.chips = rows.map((row, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sm-chip';
      const role = ROLE_TEXT[this.roleByLayer.get(row.key) ?? 'melody'];
      el.append(span('sm-chip-icon', role.icon), span('sm-chip-name', row.name), span('sm-chip-what', role.what));
      if (i < 9) el.append(span('sm-chip-key', String(i + 1)));
      el.title = row.locked
        ? 'Muted in the code with an underscore'
        : `${row.name} plays ${role.what}. Click to mute, Shift+click to hear it alone.`;
      el.disabled = row.locked;
      el.addEventListener('click', (e) => this.switchLayer(row.key, e.shiftKey));
      el.addEventListener('pointerenter', () => (this.pointedLayer = this.audible(row.key) ? row.key : null));
      el.addEventListener('pointerleave', () => (this.pointedLayer = null));
      if (row.color) el.style.setProperty('--layer', row.color);
      return { key: row.key, color: row.color, el };
    });
    this.chipsEl.replaceChildren(...this.chips.map((c) => c.el));
  }

  private switchLayer(key: string, alone: boolean) {
    const target = key.startsWith(OTHER) ? OTHER : key;
    if (alone) this.opts.layers.toggleSolo(target);
    else this.opts.layers.toggleMute(target);
    this.pointedLayer = null;
  }

  private updateChips(notes: StageNote[], playing: boolean) {
    for (const chip of this.chips) {
      let level = 0;
      let color = '';
      for (const n of notes) {
        if (n.layer !== chip.key || n.begin > this.time) continue;
        color = n.color;
        level = Math.max(level, Math.exp((-(this.time - n.begin) / Math.max(0.05, this.opts.cps())) * 6));
      }
      const on = this.audible(chip.key);
      chip.el.setAttribute('aria-pressed', String(on));
      if (color && !chip.color) chip.el.style.setProperty('--layer', color);
      chip.el.style.setProperty('--level', (playing && on ? level : 0).toFixed(2));
    }
    setText(this.playBtn, playing ? '↻ Update' : '▶ Play');
    setText(this.hintEl, playing ? '' : isTouch ? 'Tap ▶ Play to raise the curtain' : 'Press ▶ Play or Ctrl+Enter to raise the curtain');
    const { statusEl } = this.opts;
    setText(this.errorEl, statusEl.classList.contains('error') ? (statusEl.textContent ?? '') : '');
  }

  // ---- controls

  private showCode(show: boolean) {
    this.codeShown = show;
    localStorage.setItem(STORAGE_CODE, show ? '1' : '0');
    document.body.classList.toggle('stage-mode-code', show);
    this.codeBtn.textContent = show ? 'Hide code' : 'Show code';
  }

  /** Controls fade out when the pointer rests, like a video player's. */
  private wake() {
    this.root.classList.remove('is-idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => this.root.classList.add('is-idle'), IDLE_MS);
  }

  private onKey(e: KeyboardEvent) {
    if (!this.open) return;
    // A dialog another feature opened on top gets its own keys.
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      // A concept card closes, and a number being dragged goes back, before the stage does.
      if (document.querySelector('.cc-card:not([hidden]), html.scrubbing')) return;
      // Esc first closes what is open in the editor, then the spotlight, then the stage.
      if (document.querySelector('.cm-tooltip-autocomplete, .cm-panel')) return;
      if (this.opts.link.hasFocus()) this.opts.link.clearFocus();
      else this.exit();
      return;
    }
    const typing = (e.target as Element | null)?.closest?.('.cm-editor, input, select, textarea');
    if (typing || e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    const chip = this.chips[Number(e.key) - 1];
    if (chip && !chip.el.disabled) this.switchLayer(chip.key, false);
  }
}

/** What superdough makes of a sound's delay settings, near enough to draw. */
function echoOf(value: any, cps: number): StageNote['echo'] {
  const wet = Number(value?.delay ?? 0);
  if (!(wet > 0)) return null;
  const gap = Number(value.delaytime ?? (value.delaysync ?? 3 / 16) / Math.max(0.05, cps));
  const keep = Number(value.delayfeedback ?? 0.5);
  return gap > 0.02 ? { gap, keep: Math.min(0.95, Math.max(0, keep) || 0), wet: Math.min(1, wet) } : null;
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function span(cls: string, content: string): HTMLElement {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = content;
  return s;
}

function setText(el: HTMLElement, value: string) {
  if (el.textContent !== value) el.textContent = value;
}
