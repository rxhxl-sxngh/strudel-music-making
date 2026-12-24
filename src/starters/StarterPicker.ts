import { evaluate } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { starters, starterCode, type Starter, type StarterRole } from './starters';
import { examples } from '../examples';
import { isTouch } from '../touch';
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
  /** Open the quests at the one the player is on, for people who would rather build a song up step by step. */
  startQuests(): void;
  questProgress(): { done: number; total: number; next: number };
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
  private guided = el('button', 'starter-guided');
  private title = el('h2');
  private intro = el('p');

  constructor(private host: StarterHost) {
    const head = el('header', 'starter-head');
    head.append(this.title, this.intro);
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
        `Each lane is one layer, drawn from its own pattern: dots are drum hits, dashes are notes (higher dash, higher note).${isTouch ? '' : ' Hover a card to watch it loop.'}`,
      ),
    );

    this.guided.addEventListener('click', () => {
      this.dialog.close();
      this.host.startQuests();
    });

    this.dialog.append(
      head,
      this.guided,
      this.earlier,
      el('h3', 'starter-or', 'Or change a song that already plays'),
      grid,
      foot,
      this.small(),
    );
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    this.dialog.addEventListener('close', () => this.previews.forEach((p) => p.stop()));
    document.body.append(this.dialog);
  }

  /** `first` is somebody's first visit: there is no song of theirs to talk about yet. */
  open(first = false) {
    this.title.textContent = first ? 'Make music with code' : 'Start a new song';
    this.intro.textContent = first
      ? 'You write short lines of code, and they play as a loop you can hear and see. If you can code, you can do this. Pick a way in:'
      : 'The song you have now is kept under Earlier songs.';
    this.fillGuided();
    this.fillEarlier();
    if (!this.dialog.open) this.dialog.showModal();
    // Otherwise the focus ring lands on the close button.
    this.guided.focus({ preventScroll: true });
    this.dialog.scrollTo(0, 0);
    if (!this.built) {
      this.built = true;
      this.host.ready.then(() => this.previews.forEach((p) => p.build()));
    }
  }

  private fillGuided() {
    const { done, total, next } = this.host.questProgress();
    const finished = done >= total;
    const [name, text, go] = finished
      ? ['You finished the quests', 'Open them again to replay any of the twelve challenges.', 'Open quests']
      : done
        ? ['Carry on with the quests', `${done} of ${total} done. Your quest song is where you left it.`, `▶ Quest ${next}`]
        : [
            'New to music? Start here',
            'Build a song from one kick drum in twelve small challenges. Each one explains the music as code and has tests that turn green when you get it.',
            '▶ Start quest 1',
          ];
    const words = el('span', 'starter-guided-text');
    words.append(el('b', '', name), el('span', '', text));
    this.guided.classList.toggle('finished', finished);
    this.guided.replaceChildren(words, el('span', 'starter-guided-go', go));
  }

  private fillEarlier() {
    const now = this.host.getCode();
    const songs = this.host.earlierSongs().filter((s) => s.code !== now);
    this.earlier.hidden = !songs.length;
    const row = el('div', 'starter-earlier-row');
    for (const song of songs) {
      const when = new Date(song.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      row.append(
        this.songButton(songTitle(song.code), `Left ${when}`, song.code, () => {
          if (this.host.isPlaying()) this.host.evaluate();
        }),
      );
    }
    this.earlier.replaceChildren(el('h3', '', 'Earlier songs'), row);
  }

  /** Songs of a few lines, for looking at one idea. */
  private small() {
    const section = el('section', 'starter-earlier starter-small');
    const row = el('div', 'starter-earlier-row');
    for (const ex of examples) row.append(this.songButton(ex.name, ex.about, ex.code, () => this.host.evaluate()));
    section.append(el('h3', '', 'Or look at one small idea'), row);
    return section;
  }

  private songButton(name: string, note: string, code: string, opened: () => void) {
    const b = el('button', 'starter-earlier-song');
    b.append(el('b', '', name), el('span', '', note));
    b.title = code.slice(0, 400);
    b.addEventListener('click', () => {
      this.dialog.close();
      this.host.setCode(code);
      opened();
    });
    return b;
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
      el('span', 'starter-go', '▶ Play and edit'),
    );
    if (form) card.title = `Arrange gets the “${form}” song form, which suits this genre`;
    card.addEventListener('mouseenter', () => preview.play());
    card.addEventListener('focus', () => preview.play());
    card.addEventListener('mouseleave', () => preview.stop());
    card.addEventListener('blur', () => preview.stop());
    card.addEventListener('click', () => this.pick(s));
    return card;
  }

  private pick(s: Starter) {
    this.dialog.close();
    this.host.setCode(starterCode(s, isTouch));
    this.host.useForm(s.form);
    this.host.evaluate();
  }
}
