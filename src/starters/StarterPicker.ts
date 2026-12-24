import { evaluate } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { starters, starterCode, type Starter, type StarterRole } from './starters';
import { songTitle, type ShelvedSong } from '../shelf/shelf';
import './starters.css';

export interface StarterHost {
  getCode(): string;
  /** Replaces the song. The host keeps the old one among the earlier songs. */
  setCode(code: string): void;
  /** Play the code now (also starts playback if stopped). */
  evaluate(): void;
  isPlaying(): boolean;
  /** Point the Arrange panel at a song form by id. */
  useForm(id: string): void;
  /** Name of an Arrange form, for the card's "pairs with" line. */
  formName(id: string): string | undefined;
  /** Resolves once Strudel's functions are in scope, so previews can be built. */
  ready: Promise<void>;
  /** Show the Quests tab, for people who would rather build a song up step by step. */
  openQuests(): void;
  /** Songs that were in the editor before, newest first. */
  earlierSongs(): ShelvedSong[];
}

/** Same colours as the Arrange panel's roles. */
const roleColor: Record<StarterRole, string> = {
  drums: '#ff8a5b',
  bass: '#b388ff',
  chords: '#5fb3ff',
  lead: '#5fe0b0',
};

const BARS = 4;

interface Dot {
  lane: number;
  begin: number;
  end: number;
  /** 0 (low) to 1 (high) within the lane, or -1 for unpitched sounds. */
  y: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Ask each layer's pattern for its events over the four-bar loop. No audio involved. */
async function previewDots(s: Starter): Promise<Dot[]> {
  const dots: Dot[] = [];
  for (const [lane, layer] of s.layers.entries()) {
    try {
      const { pattern } = await evaluate(layer.code, transpiler);
      const haps = pattern.queryArc(0, BARS).filter((h: any) => h.hasOnset());
      const notes = haps.map((h: any) => noteNumber(h.value.note)).filter((n: number | undefined) => n !== undefined);
      const lo = Math.min(...notes);
      const hi = Math.max(...notes);
      for (const h of haps) {
        const n = noteNumber(h.value.note);
        const y = n === undefined ? -1 : hi > lo ? (n - lo) / (hi - lo) : 0.5;
        dots.push({ lane, begin: h.whole.begin.valueOf(), end: h.whole.end.valueOf(), y });
      }
    } catch (e) {
      console.warn(`starter preview failed for ${s.id}/${layer.label}`, e);
    }
  }
  return dots;
}

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
function noteNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const m = v.toLowerCase().match(/^([a-g])([#sb]*)(-?\d+)$/);
  if (!m) return undefined;
  let n = PC[m[1]];
  for (const a of m[2]) n += a === 'b' ? -1 : 1;
  return (Number(m[3]) + 1) * 12 + n;
}

/** A card's preview: one lane per layer, four bars, with a silent playhead while hovered. */
class Preview {
  readonly canvas = el('canvas', 'starter-preview');
  private dots: Dot[] = [];
  private raf = 0;
  private start = 0;

  constructor(private s: Starter) {
    this.canvas.width = 320;
    this.canvas.height = 112;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', `Four bars of ${s.name}: ${s.layers.map((l) => l.label).join(', ')}`);
  }

  async build() {
    this.dots = await previewDots(this.s);
    if (!this.raf) this.draw(null);
  }

  play() {
    cancelAnimationFrame(this.raf);
    this.start = performance.now();
    const secondsPerBar = (60 / this.s.bpm) * 4;
    const tick = () => {
      const t = ((performance.now() - this.start) / 1000 / secondsPerBar) % BARS;
      this.draw(t);
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.draw(null);
  }

  private draw(t: number | null) {
    const c = this.canvas.getContext('2d');
    if (!c) return;
    const { width: w, height: h } = this.canvas;
    const lanes = this.s.layers.length;
    const labelW = 52;
    const laneH = h / lanes;
    const x = (time: number) => labelW + ((w - labelW - 4) * time) / BARS;
    c.clearRect(0, 0, w, h);

    c.font = '11px system-ui, sans-serif';
    c.textBaseline = 'middle';
    this.s.layers.forEach((layer, i) => {
      c.fillStyle = roleColor[layer.role];
      c.globalAlpha = 0.9;
      c.fillText(layer.label, 4, laneH * (i + 0.5));
      c.globalAlpha = 0.06;
      c.fillRect(labelW, laneH * i + 2, w - labelW - 4, laneH - 4);
    });
    c.globalAlpha = 0.25;
    c.fillStyle = '#8a93a6';
    for (let b = 1; b < BARS; b++) c.fillRect(Math.round(x(b)), 0, 1, h);

    for (const d of this.dots) {
      const color = roleColor[this.s.layers[d.lane].role];
      const top = laneH * d.lane;
      const lit = t !== null && t >= d.begin && t < Math.max(d.end, d.begin + 0.06);
      c.globalAlpha = t === null ? 0.85 : lit ? 1 : 0.4;
      c.fillStyle = color;
      if (d.y < 0) {
        const r = lit ? 3.4 : 2.4;
        c.beginPath();
        c.arc(x(d.begin) + 2, top + laneH / 2, r, 0, Math.PI * 2);
        c.fill();
      } else {
        const y = top + laneH - 5 - d.y * (laneH - 10);
        const len = Math.max(3, x(d.end) - x(d.begin) - 1.5);
        c.fillRect(x(d.begin), y - (lit ? 2 : 1.5), len, lit ? 4 : 3);
      }
    }
    if (t !== null) {
      c.globalAlpha = 0.9;
      c.fillStyle = '#e6e8ee';
      c.fillRect(Math.round(x(t)), 0, 1.5, h);
    }
    c.globalAlpha = 1;
  }
}

/**
 * "New song": a dialog of genre starters. Picking one replaces the code with
 * a four-layer song that plays straight away and points Arrange at a song
 * form that suits the genre.
 */
export class StarterPicker {
  private dialog = el('dialog', 'starter-dialog');
  private previews: Preview[] = [];
  private built = false;
  private earlier = el('section', 'starter-earlier');

  constructor(private host: StarterHost) {
    const head = el('header', 'starter-head');
    head.append(
      el('h2', '', 'Start a new song'),
      el(
        'p',
        '',
        'Pick a sound. You get four layers that already play together, each with a note on what to change first. Change one thing, press Play, listen. The song you have now is kept under Earlier songs.',
      ),
    );
    const close = el('button', 'starter-close', '✕');
    close.title = 'Close (Esc)';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => this.dialog.close());
    head.append(close);

    const grid = el('div', 'starter-grid');
    for (const s of starters) grid.append(this.card(s));

    const foot = el('footer', 'starter-foot');
    foot.append(
      el(
        'span',
        '',
        'Each lane above is one layer, drawn from its own pattern: dots are drum hits, dashes are notes (higher dash, higher note). Hover a card to watch it loop.',
      ),
    );

    const guided = el('button', 'small starter-quests', 'New to music? Build a song step by step');
    guided.addEventListener('click', () => {
      this.dialog.close();
      this.host.openQuests();
    });
    foot.append(guided);

    this.dialog.append(head, this.earlier, grid, foot);
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    this.dialog.addEventListener('close', () => this.previews.forEach((p) => p.stop()));
    document.body.append(this.dialog);
  }

  open() {
    this.fillEarlier();
    if (!this.dialog.open) this.dialog.showModal();
    if (!this.built) {
      this.built = true;
      this.host.ready.then(() => this.previews.forEach((p) => p.build()));
    }
  }

  private fillEarlier() {
    const now = this.host.getCode();
    const songs = this.host.earlierSongs().filter((s) => s.code !== now);
    this.earlier.hidden = !songs.length;
    const row = el('div', 'starter-earlier-row');
    for (const song of songs) {
      const b = el('button', 'starter-earlier-song');
      const when = new Date(song.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      b.append(el('b', '', songTitle(song.code)), el('span', '', `Left ${when}`));
      b.title = song.code.slice(0, 400);
      b.addEventListener('click', () => {
        this.dialog.close();
        this.host.setCode(song.code);
        if (this.host.isPlaying()) this.host.evaluate();
      });
      row.append(b);
    }
    this.earlier.replaceChildren(el('h3', '', 'Earlier songs'), row);
  }

  private card(s: Starter) {
    const card = el('button', 'starter-card');
    card.style.setProperty('--accent', s.color);
    const preview = new Preview(s);
    this.previews.push(preview);
    const form = this.host.formName(s.form);
    card.append(
      el('span', 'starter-name', s.name),
      el('span', 'starter-meta', `${s.bpm} BPM · ${s.key}`),
      el('span', 'starter-vibe', s.vibe),
      preview.canvas,
      el('span', 'starter-go', form ? `Start · pairs with “${form}” in Arrange` : 'Start'),
    );
    card.addEventListener('mouseenter', () => preview.play());
    card.addEventListener('focus', () => preview.play());
    card.addEventListener('mouseleave', () => preview.stop());
    card.addEventListener('blur', () => preview.stop());
    card.addEventListener('click', () => this.pick(s));
    return card;
  }

  private pick(s: Starter) {
    this.dialog.close();
    this.host.setCode(starterCode(s));
    this.host.useForm(s.form);
    this.host.evaluate();
  }
}
