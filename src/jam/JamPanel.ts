import { announce } from '../access/announce';
import { getAudioContext, superdough } from '@strudel/webaudio';
import type { KeyStore, Mode } from '../key';
import { modeOfSteps } from '../key/songKey';
import { isTouch } from '../touch';

/**
 * Jam: play notes on the computer keyboard in time with the loop, then
 * capture what you just played as a line of Strudel code.
 *
 * This is the producer habit of noodling on a MIDI keyboard over a loop
 * until something sticks, with "capture" in the style of retrospective
 * recording: you never have to press record first, the last few bars are
 * always kept.
 */

export const scales: Record<string, number[]> = {
  'minor:pentatonic': [0, 3, 5, 7, 10],
  'major:pentatonic': [0, 2, 4, 7, 9],
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

const scaleLabels: Record<string, string> = {
  'minor:pentatonic': 'minor pentatonic (safest)',
  'major:pentatonic': 'major pentatonic',
  minor: 'minor (natural)',
  major: 'major',
  dorian: 'dorian',
  blues: 'blues',
};

const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];
const SOUNDS = ['triangle', 'sawtooth', 'square', 'sine', 'gm_epiano1', 'gm_vibraphone'];
const STORAGE = 'smm:jam';

export interface JamHost {
  now(): number;
  cps(): number;
  isPlaying(): boolean;
  getCode(): string;
  setCode(code: string): void;
  evaluate(): void;
}

interface Played {
  cycle: number;
  degree: number;
}

interface Settings {
  root: number;
  scale: string;
  sound: string;
  octave: number;
  bars: number;
  grid: number;
}

/** MIDI note for a scale index, wrapping into other octaves the way Strudel's n().scale() does. */
export function degreeToMidi(degree: number, root: number, octave: number, scale: number[]): number {
  const len = scale.length;
  const oct = Math.floor(degree / len);
  const idx = ((degree % len) + len) % len;
  return (octave + 1) * 12 + root + oct * 12 + scale[idx];
}

function noteName(midi: number): string {
  return `${ROOTS[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * Turns played notes into mini-notation: one `[...]` per bar, inside `<...>`
 * so each cycle plays the next bar. Notes are quantized to `grid` steps a bar.
 */
export function toMini(notes: Played[], startBar: number, bars: number, grid: number): string {
  const steps: number[][][] = Array.from({ length: bars }, () => Array.from({ length: grid }, () => []));
  for (const n of notes) {
    const pos = Math.round((n.cycle - startBar) * grid);
    const bar = Math.floor(pos / grid);
    if (bar < 0 || bar >= bars) continue;
    const slot = steps[bar][pos % grid];
    if (!slot.includes(n.degree)) slot.push(n.degree);
  }
  const barStr = (bar: number[][]) => {
    const tokens = bar.map((s) => (s.length === 0 ? '~' : s.length === 1 ? String(s[0]) : `[${s.sort((a, b) => a - b).join(',')}]`));
    // Shorten "0 ~ ~ ~" style runs by halving the grid while every odd step is a rest.
    let t = tokens;
    while (t.length > 1 && t.length % 2 === 0 && t.every((x, i) => i % 2 === 0 || x === '~')) t = t.filter((_, i) => i % 2 === 0);
    return t.length === 1 ? t[0] : `[${t.join(' ')}]`;
  };
  const parts = steps.map(barStr);
  return parts.length === 1 ? parts[0].replace(/^\[(.*)\]$/, '$1') : `<${parts.join(' ')}>`;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export class JamPanel {
  readonly root = el('div', 'jam');
  private played: Played[] = [];
  private settings: Settings;
  private pads: HTMLButtonElement[] = [];
  private strip = document.createElement('canvas');
  private msg = el('p', 'jam-msg');
  private rootSelect?: HTMLSelectElement;
  private scaleSelect?: HTMLSelectElement;
  private octaveShift = 0;
  /** Fallback clock for when the loop isn't playing. */
  private freeStart = performance.now();

  constructor(private host: JamHost, private songKey: KeyStore) {
    this.settings = { root: 0, scale: 'minor:pentatonic', sound: 'triangle', octave: 4, bars: 2, grid: 8 };
    try {
      Object.assign(this.settings, JSON.parse(localStorage.getItem(STORAGE) ?? '{}'));
    } catch {
      // keep defaults
    }
    this.build();
    songKey.onChange(() => this.followKey());
    const tick = () => {
      this.drawStrip();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private get scale() {
    return scales[this.settings.scale] ?? scales['minor:pentatonic'];
  }

  private now(): number {
    if (this.host.isPlaying()) return this.host.now();
    return ((performance.now() - this.freeStart) / 1000) * this.host.cps();
  }

  private save() {
    localStorage.setItem(STORAGE, JSON.stringify(this.settings));
  }

  /** Play in the song's key. A scale that already fits it stays, so your choice of five or seven notes holds. */
  private followKey() {
    const { root, mode } = this.songKey.key;
    this.settings.root = root;
    if (!this.fits(mode)) this.settings.scale = mode === 'dorian' ? 'dorian' : `${mode}:pentatonic`;
    this.save();
    this.rootSelect!.value = String(root);
    this.scaleSelect!.value = this.settings.scale;
    this.renderPads();
  }

  private fits(mode: Mode) {
    const five = this.scale.length < 7;
    return five ? (modeOfSteps(this.scale) === 'major') === (mode === 'major') : modeOfSteps(this.scale) === mode;
  }

  private pickKey() {
    const mode = this.songKey.key.mode;
    this.songKey.pick({ root: this.settings.root, mode: this.fits(mode) ? mode : modeOfSteps(this.scale) });
  }

  private build() {
    const bar = el('div', 'jam-bar');
    const select = (label: string, options: [string, string][], value: string, onChange: (v: string) => void, title = '') => {
      const f = el('label', 'field');
      const s = document.createElement('select');
      for (const [v, t] of options) s.add(new Option(t, v, false, v === value));
      s.addEventListener('change', () => {
        onChange(s.value);
        this.save();
        this.renderPads();
      });
      s.title = title;
      f.append(el('span', '', label), s);
      if (label === 'Key') this.rootSelect = s;
      if (label === 'Scale') this.scaleSelect = s;
      return f;
    };
    bar.append(
      select('Key', ROOTS.map((r, i) => [String(i), r]), String(this.settings.root), (v) => {
        this.settings.root = Number(v);
        this.pickKey();
      }, 'The home note of your song'),
      select(
        'Scale',
        Object.keys(scales).map((k) => [k, scaleLabels[k]]),
        this.settings.scale,
        (v) => {
          this.settings.scale = v;
          this.pickKey();
        },
        'Only notes from this scale are on the keys, so nothing sounds wrong',
      ),
      select('Sound', SOUNDS.map((s) => [s, s]), this.settings.sound, (v) => (this.settings.sound = v)),
      select(
        'Capture',
        [['1', '1 bar'], ['2', '2 bars'], ['4', '4 bars']],
        String(this.settings.bars),
        (v) => (this.settings.bars = Number(v)),
        'How many bars to turn into code',
      ),
      select(
        'Snap',
        [['4', 'quarters'], ['8', 'eighths'], ['16', 'sixteenths']],
        String(this.settings.grid),
        (v) => (this.settings.grid = Number(v)),
        'Notes snap to this grid when captured',
      ),
    );

    const keyboard = el('div', 'jam-keys');
    keyboard.tabIndex = 0;
    keyboard.setAttribute('role', 'application');
    keyboard.setAttribute('aria-label', 'Jam keyboard. Keys A to semicolon play notes, Z and X change octave.');
    for (let i = 0; i < KEYS.length; i++) {
      const pad = el('button', 'pad');
      pad.tabIndex = -1;
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        keyboard.focus();
        this.play(i);
      });
      this.pads.push(pad);
      keyboard.append(pad);
    }
    keyboard.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const k = e.key.toLowerCase();
      const i = KEYS.indexOf(k);
      if (i >= 0) {
        e.preventDefault();
        this.play(i);
      } else if (k === 'z' || k === 'x') {
        e.preventDefault();
        this.octaveShift = Math.max(-2, Math.min(2, this.octaveShift + (k === 'z' ? -1 : 1)));
        this.renderPads();
        announce('octave', `Keys from ${this.pads[0].querySelector('span')!.textContent} to ${this.pads[KEYS.length - 1].querySelector('span')!.textContent}`);
      }
    });
    keyboard.addEventListener('focus', () => this.root.classList.add('armed'));
    keyboard.addEventListener('blur', () => this.root.classList.remove('armed'));

    const actions = el('div', 'jam-actions');
    const capture = el('button', 'primary small', 'Capture to code');
    capture.title = 'Turn the last bars you played into a new block of code';
    capture.addEventListener('click', () => this.capture());
    const clear = el('button', 'small', 'Clear');
    clear.addEventListener('click', () => {
      this.played = [];
      this.msg.textContent = '';
    });
    actions.append(capture, clear, this.msg);

    this.msg.setAttribute('role', 'status');
    this.strip.className = 'jam-strip';
    this.root.append(bar, keyboard, this.strip, actions);
    this.renderPads();
    const how = isTouch ? 'Tap the pads to play.' : 'Click the keys, then play with A S D F G H J K L ; (Z and X shift the octave).';
    this.msg.textContent = `${how} Play along with your loop; nothing is recorded until you press Capture.`;
  }

  private renderPads() {
    const { root, octave } = this.settings;
    this.pads.forEach((pad, i) => {
      const degree = i + this.octaveShift * this.scale.length;
      const midi = degreeToMidi(degree, root, octave, this.scale);
      const isRoot = ((degree % this.scale.length) + this.scale.length) % this.scale.length === 0;
      pad.classList.toggle('root', isRoot);
      pad.style.setProperty('--hue', String((((degree % this.scale.length) + this.scale.length) % this.scale.length) * (300 / this.scale.length) + 190));
      pad.innerHTML = `<kbd>${KEYS[i].toUpperCase()}</kbd><span>${noteName(midi)}</span><small>${degree}</small>`;
      pad.title = `n ${degree} = ${noteName(midi)}${isRoot ? ' (home note)' : ''}`;
    });
  }

  private play(i: number) {
    const degree = i + this.octaveShift * this.scale.length;
    const midi = degreeToMidi(degree, this.settings.root, this.settings.octave, this.scale);
    const ac = getAudioContext();
    if (ac.state !== 'running') ac.resume();
    const sustain = this.settings.sound.startsWith('gm_') ? 0.6 : 0.25;
    superdough(
      { s: this.settings.sound, note: midi, gain: 0.7, decay: 0.2, sustain: 0.4, release: 0.15, lpf: 3000, room: 0.2 },
      ac.currentTime + 0.01,
      sustain,
    );
    this.played.push({ cycle: this.now(), degree });
    // Keep a generous window; old notes are never needed.
    const cutoff = this.now() - 16;
    if (this.played.length > 512 || this.played[0].cycle < cutoff) this.played = this.played.filter((p) => p.cycle >= cutoff);
    const pad = this.pads[i];
    pad.classList.remove('hit');
    void pad.offsetWidth;
    pad.classList.add('hit');
  }

  /** The bars a capture would take: the last N bars that end where your last note was. */
  private window(): [number, number] {
    const bars = this.settings.bars;
    const last = this.played.length ? this.played[this.played.length - 1].cycle : this.now();
    const end = Math.floor(last + 0.5 / this.settings.grid) + 1;
    return [end - bars, end];
  }

  private capture() {
    if (!this.played.length) {
      this.msg.textContent = 'Play a few notes first.';
      return;
    }
    const [start] = this.window();
    const { bars, grid, root, scale, sound, octave } = this.settings;
    const mini = toMini(this.played, start, bars, grid);
    const code = this.host.getCode();
    let name = 'jam';
    for (let i = 2; new RegExp(`^${name}\\s*:`, 'm').test(code); i++) name = `jam${i}`;
    const scaleName = `${ROOTS[root]}${octave}:${scale}`;
    const block = [
      '',
      `// Captured from Jam: ${bars} bar${bars > 1 ? 's' : ''} in ${ROOTS[root]} ${scale.replace(':', ' ')}.`,
      `// Each number is a step in the scale, ~ is a rest, [a b] squeezes notes into one step.`,
      `${name}: n("${mini}")`,
      `  .scale("${scaleName}")`,
      `  .s("${sound}").decay(.2).sustain(.4).release(.15).lpf(3000).room(.2)`,
      '',
    ].join('\n');
    this.host.setCode(code.replace(/\s*$/, '\n') + block);
    if (this.host.isPlaying()) this.host.evaluate();
    this.msg.textContent = `Added "${name}" to the end of your code${this.host.isPlaying() ? ' and it is looping now' : ''}. Edit the numbers to change notes.`;
    this.played = [];
  }

  private drawStrip() {
    const c = this.strip;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = c.getBoundingClientRect();
    if (!width || !height) return;
    if (c.width !== Math.round(width * dpr)) c.width = Math.round(width * dpr);
    if (c.height !== Math.round(height * dpr)) c.height = Math.round(height * dpr);
    const ctx = c.getContext('2d')!;
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);

    const { bars, grid } = this.settings;
    const now = this.now();
    // Show the current bar and the bars before it, so you see what you just played.
    const viewEnd = Math.floor(now) + 1;
    const viewStart = viewEnd - Math.max(bars, 2);
    const span = viewEnd - viewStart;
    const toX = (cyc: number) => ((cyc - viewStart) / span) * w;
    const [capStart, capEnd] = this.window();

    if (this.played.length) {
      ctx.fillStyle = 'rgba(95,179,255,0.08)';
      ctx.fillRect(toX(capStart), 0, toX(capEnd) - toX(capStart), h);
    }
    for (let b = viewStart; b <= viewEnd; b++) {
      for (let s = 0; s < grid; s++) {
        const x = toX(b + s / grid);
        ctx.fillStyle = s === 0 ? 'rgba(255,255,255,0.22)' : s % (grid / 4) === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.035)';
        ctx.fillRect(x, 0, Math.max(1, dpr), h);
      }
    }
    const len = this.scale.length;
    const visible = this.played.filter((p) => p.cycle >= viewStart - 0.1);
    // Fit the rows to the notes on screen, with at least the ten keys' range.
    const lo = Math.min(this.octaveShift * len, ...visible.map((p) => p.degree));
    const hi = Math.max(this.octaveShift * len + KEYS.length - 1, ...visible.map((p) => p.degree));
    const rows = hi - lo + 1;
    const rowH = h / rows;
    const stepW = w / span / grid;
    for (const p of visible) {
      const q = Math.round(p.cycle * grid) / grid;
      const y = h - (p.degree - lo + 1) * rowH;
      const idx = ((p.degree % len) + len) % len;
      ctx.fillStyle = `hsl(${idx * (300 / len) + 190} 85% ${idx === 0 ? 70 : 60}%)`;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(toX(p.cycle) - dpr, y, 2 * dpr, rowH);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.roundRect(toX(q) + dpr, y + 1, Math.max(stepW - 2 * dpr, 3 * dpr), Math.max(rowH - 2, 2), 3 * dpr);
      ctx.fill();
    }
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(toX(now), 0, 2 * dpr, h);
  }
}
