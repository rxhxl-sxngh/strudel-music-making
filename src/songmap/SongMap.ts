import type { EditorView } from '@codemirror/view';
import { focusUnlessTouch, isTouch } from '../touch';
import { isOnAt, laneOfHap, readSong, type Song, type Step, type Structure } from './model';
import { SourceMarks } from './sourceMarks';

/*
 * The song map: the whole song as blocks over time, read out of the code. It
 * only shows and points; the code is where a song is changed (Arrange is the
 * place to edit sections with the mouse, and it writes code this map reads).
 */

type Queryable = { queryArc(begin: number, end: number): Hap[] };

export interface SongMapHost {
  now(): number;
  cps(): number;
  isPlaying(): boolean;
  getCode(): string;
  colorOf(hap: Hap): string;
  /** The colour of the layer at this place in the code, or null when the code has no layers. */
  colorAt(code: string, offset: number): string | null;
  nameOf(hap: Hap): string;
  /** Arrange is switching parts on and off itself, so the code isn't the whole story. */
  isSongMode(): boolean;
  openArrange(): void;
  /** Play from a bar, starting if stopped. */
  playFrom(bar: number): void;
}

const STORAGE = 'smm:songmap';
const NEUTRAL = '#7f8aa3';
/** Time spent reading bars before letting the page breathe. */
const SLICE_MS = 4;

interface LaneSound {
  /** Sounds started in each bar, filled in as the song is read. */
  counts: number[];
  max: number;
  /** An event of the sound this lane plays most, which gives the lane its colour. */
  sample: Hap | null;
  sampleCount: number;
  names: Map<string, number>;
}

interface Block {
  el: HTMLElement;
  from: number;
  to: number;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const barsText = (from: number, to: number) => {
  const a = Math.floor(from + 1e-6) + 1;
  const b = Math.ceil(to - 1e-6);
  return a >= b ? `bar ${a}` : `bars ${a} to ${b}`;
};

export class SongMap {
  readonly root = el('section', 'songmap');
  private song: Song | null = null;
  /** The code that `song` was read from. */
  private code = '';
  private pending: { song: Song | null; code: string } | undefined;
  private shape = '';
  private sounds: LaneSound[] = [];
  private pattern: Queryable | null = null;
  /** Goes up whenever the reading of bars has to start over. */
  private reading = 0;
  private marks: SourceMarks;
  private open = localStorage.getItem(STORAGE) === 'open';
  private songMode = false;
  private blocks: Block[] = [];
  private colors = '';
  private lastColorCheck = 0;
  private unmark: number | undefined;
  private editTimer: number | undefined;
  private onBar = false;

  private toggle = el('button', 'sm-toggle');
  private where = el('span', 'sm-where');
  private length = el('span', 'sm-length');
  private arrange = el('button', 'small sm-arrange');
  private note = el('p', 'sm-note');
  private grid = el('div', 'sm-grid');
  private ruler = el('div', 'sm-ruler');
  private over = el('div', 'sm-over');
  private playhead = el('div', 'sm-playhead');
  private hoverLine = el('div', 'sm-hoverline');
  private strips: { canvas: HTMLCanvasElement; lanes: number[] }[] = [];

  constructor(
    private view: EditorView,
    private host: SongMapHost,
  ) {
    this.root.setAttribute('aria-label', 'Song map');
    this.root.hidden = true;
    this.marks = new SourceMarks(view, () => this.edited());

    this.toggle.type = this.arrange.type = 'button';
    this.toggle.addEventListener('click', () => {
      this.open = !this.open;
      localStorage.setItem(STORAGE, this.open ? 'open' : 'closed');
      this.render();
    });
    this.arrange.addEventListener('click', () => host.openArrange());
    const head = el('header', 'sm-head');
    head.append(this.toggle, this.where, this.length, this.arrange);
    this.setUpRuler();
    this.root.append(head, this.note, this.grid);
    new ResizeObserver(() => this.draw()).observe(this.grid);

    this.read(host.getCode());
    const tick = (at: number) => {
      this.frame(at);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Read the code about to run. The map only switches once it does run. */
  prepare(code: string) {
    this.pending = { song: readSong(code), code };
  }

  /** The code from `prepare` runs now, as this pattern (before mutes and solos). */
  setPattern(pattern: Queryable) {
    // Something else is being played, a quest's target for one.
    if (this.pending === undefined) return;
    const { song, code } = this.pending;
    this.pending = undefined;
    this.pattern = pattern;
    this.show(song, code);
  }

  // ---- reading

  /** While stopped the map follows your typing; while playing it shows what you hear. */
  private edited() {
    clearTimeout(this.editTimer);
    this.editTimer = window.setTimeout(() => {
      if (!this.host.isPlaying()) this.read(this.host.getCode());
    }, 300);
  }

  private read(code: string) {
    const song = readSong(code);
    // Half-typed code doesn't parse; keep showing the last version that did.
    if (!song && code.trim()) return;
    this.pattern = null;
    this.show(song, code);
  }

  private show(song: Song | null, code: string) {
    this.marks.sync();
    // Keep each part's colour while its code is being edited.
    const known = new Map(this.song?.lanes.map((l, i) => [l.name, this.sounds[i]?.sample ?? null]));
    this.song = song;
    this.code = code;
    this.root.hidden = !song;
    this.reading++;
    // Dragging a number re-runs the code many times a second; only rebuild when the map differs.
    const shape = JSON.stringify(song, (k, v) => (k === 'src' || k === 'ranges' || k === 'text' ? undefined : v));
    const same = shape === this.shape;
    this.shape = shape;
    if (!song) return;
    if (!same || !this.pattern) this.sounds = song.lanes.map((l) => ({ counts: [], max: 0, sample: known.get(l.name) ?? null, sampleCount: 0, names: new Map() }));
    if (!same) this.render();
    this.listen();
    this.draw();
  }

  /** Counts what each lane plays in every bar, a few milliseconds at a time. */
  private listen() {
    const { song, pattern } = this;
    if (!song || !pattern || this.songMode) return;
    const turn = ++this.reading;
    const fresh: LaneSound[] = song.lanes.map(() => ({ counts: [], max: 0, sample: null, sampleCount: 0, names: new Map() }));
    let bar = 0;
    const slice = () => {
      if (turn !== this.reading) return;
      const until = performance.now() + SLICE_MS;
      try {
        while (bar < song.bars && performance.now() < until) this.listenTo(pattern, song, fresh, bar++);
      } catch {
        return; // Some patterns only work inside the scheduler; the blocks still show.
      }
      this.sounds = fresh;
      this.draw();
      if (bar < song.bars) setTimeout(slice, 16);
    };
    slice();
  }

  private listenTo(pattern: Queryable, song: Song, sounds: LaneSound[], bar: number) {
    for (const s of sounds) s.counts[bar] = 0;
    for (const hap of pattern.queryArc(bar, bar + 1)) {
      if (!hap.whole || !hap.hasOnset() || hap.value?.gain === 0) continue;
      const s = sounds[laneOfHap(song.lanes, hap as any)];
      if (!s) continue;
      s.max = Math.max(s.max, ++s.counts[bar]);
      const name = this.host.nameOf(hap);
      const n = (s.names.get(name) ?? 0) + 1;
      s.names.set(name, n);
      if (n > s.sampleCount) [s.sample, s.sampleCount] = [hap, n];
    }
  }

  private colorOf(lane: number): string {
    const sample = this.sounds[lane]?.sample;
    const src = this.song?.lanes[lane]?.src;
    return (src && this.host.colorAt(this.code, src[0])) ?? (sample ? this.host.colorOf(sample) : NEUTRAL);
  }

  // ---- drawing

  private render() {
    const { song } = this;
    if (!song) return;
    const looping = song.bars === 1;
    this.root.classList.toggle('open', this.open);
    this.toggle.textContent = `${this.open ? '▾' : '▸'} Song map`;
    this.toggle.setAttribute('aria-expanded', String(this.open));
    this.toggle.title = this.open ? 'Hide the parts' : 'Show every part on its own line';
    this.toggle.disabled = looping;
    this.arrange.hidden = song.form === 'song' && !this.songMode;
    this.arrange.textContent = this.songMode ? 'Open Arrange' : 'Make it a song';
    this.arrange.title = this.songMode ? 'Song mode is on there' : 'Open Arrange, where parts come and go by section';
    this.note.hidden = !looping && !this.songMode;
    if (this.songMode) {
      this.note.textContent = 'Arrange is steering right now, and its sections are not in the code yet. Press Write into code there to see them here.';
    } else {
      this.note.replaceChildren('Every bar is the same. Swap a note for ', el('code', '', '<c2 eb2>'), ' and it takes turns, one per bar.');
    }
    this.grid.hidden = looping;
    this.blocks = [];
    this.strips = [];
    const lit = document.activeElement?.closest('.sm-grid') === this.grid;
    this.grid.replaceChildren();
    if (looping) return;

    this.grid.append(el('span', 'sm-label sm-muted', 'bar'), this.ruler);
    this.fillRuler(song);

    const sections = this.row(song.form === 'song' ? 'sections' : 'each bar', 'sm-sections', song.lanes.map((_, i) => i));
    song.sections.forEach((s, i) => {
      const names = s.playing.map((l) => song.lanes[l].name);
      const who = names.length ? `${names.join(', ')} ${names.length === 1 ? 'plays' : 'play'}` : 'nothing plays';
      const again = song.sections.findIndex((x) => x.key === s.key);
      const repeats = song.form === 'song' && again < i ? ` Same parts as ${barsText(song.sections[again].from, song.sections[again].to)}.` : '';
      const title = song.form === 'song' ? `${s.name}, ${barsText(s.from, s.to)}: ${who}.${repeats}` : `Bar ${s.name}: ${who}.`;
      this.block(sections, s, s.name, title, () => this.song?.sections[i]?.src ?? []);
    });

    if (this.open) song.lanes.forEach((lane, i) => this.lane(song, i, lane.main));
    this.grid.append(this.over);
    this.over.replaceChildren(this.playhead, this.hoverLine);
    if (lit) this.grid.querySelector<HTMLElement>('.sm-block')?.focus();
    this.draw();
  }

  private row(label: string, cls: string, lanes: number[], onLabel?: () => void): HTMLElement {
    const name = onLabel ? el('button', 'sm-label', label) : el('span', 'sm-label sm-muted', label);
    if (onLabel) {
      name.title = `Go to ${label} in the code`;
      name.addEventListener('click', onLabel);
    }
    const row = el('div', `sm-row ${cls}`);
    const canvas = el('canvas', 'sm-strip');
    row.append(canvas);
    row.addEventListener('keydown', (e) => this.arrowKeys(e, row));
    this.strips.push({ canvas, lanes });
    this.grid.append(name, row);
    return row;
  }

  private lane(song: Song, index: number, main: Structure | null) {
    const { name, muted } = song.lanes[index];
    const row = this.row(name, 'sm-lane', [index], () => {
      const src = this.song?.lanes[index]?.src;
      if (src) this.goTo([src]);
    });
    row.classList.toggle('off', muted);
    if (!main) {
      const src = () => (this.song ? [this.song.lanes[index].src] : []);
      return void this.block(row, { from: 0, to: song.bars }, '', `${name} plays the same bar over and over.`, src).classList.add('same');
    }
    const steps: (Step & { at: number })[] = [];
    for (let round = 0; round * main.bars < song.bars - 1e-6; round++) {
      main.steps.forEach((s, at) => {
        const from = s.from + round * main.bars;
        if (from < song.bars - 1e-6) steps.push({ ...s, at, from, to: Math.min(s.to + round * main.bars, song.bars) });
      });
    }
    for (const s of steps) {
      const off = s.off || !isOnAt(song.lanes[index], s.from);
      const what = main.kind === 'gate' ? (off ? 'is silent' : 'plays') : off ? 'is silent' : `plays ${s.label}`;
      const b = this.block(row, s, main.kind === 'gate' ? '' : s.label, `${name} ${what}, ${barsText(s.from, s.to)}.`, () => {
        const step = this.song?.lanes[index]?.main?.steps[s.at];
        return step ? [step.src] : [];
      });
      b.classList.toggle('off', off);
    }
  }

  private block(row: HTMLElement, { from, to }: { from: number; to: number }, label: string, title: string, src: () => [number, number][]) {
    const bars = this.song!.bars;
    const b = el('button', 'sm-block');
    b.type = 'button';
    b.append(el('span', 'sm-name', label));
    b.style.left = `${(from / bars) * 100}%`;
    b.style.width = `${((to - from) / bars) * 100}%`;
    b.title = `${title} ${isTouch ? 'Tap' : 'Click'} to see the code.`;
    b.setAttribute('aria-label', title);
    // One Tab stop per row; the arrow keys move along it.
    b.tabIndex = row.querySelector('.sm-block') ? -1 : 0;
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && this.point(src()));
    b.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && this.point([]));
    b.addEventListener('click', () => this.goTo(src()));
    row.append(b);
    this.blocks.push({ el: b, from, to });
    return b;
  }

  private arrowKeys(e: KeyboardEvent, row: HTMLElement) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    const all = [...row.querySelectorAll<HTMLElement>('.sm-block')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = all[i + by];
    if (i < 0 || !next) return;
    e.preventDefault();
    all[i].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }

  private point(ranges: [number, number][]) {
    clearTimeout(this.unmark);
    this.marks.show(ranges);
  }

  private goTo(ranges: [number, number][]) {
    if (!this.marks.select(ranges)) return;
    this.point(ranges);
    // A finger has no hover to end, so the outline ends by itself.
    this.unmark = window.setTimeout(() => this.marks.show([]), 2500);
    focusUnlessTouch(this.view);
  }

  private draw() {
    const { song } = this;
    if (!song) return;
    this.colors = song.lanes.map((_, i) => this.colorOf(i)).join();
    const dpr = window.devicePixelRatio || 1;
    this.grid.querySelectorAll<HTMLElement>('button.sm-label').forEach((l, i) => l.style.setProperty('--lane', this.colorOf(i)));
    for (const { canvas, lanes } of this.strips) {
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (!w || !h) continue;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      const bandH = h / lanes.length;
      const barW = w / song.bars;
      const gap = barW > 5 * dpr ? dpr : 0;
      lanes.forEach((lane, band) => {
        const s = this.sounds[lane];
        ctx.fillStyle = this.colorOf(lane);
        for (let bar = 0; bar < song.bars; bar++) {
          const heard = s?.counts[bar];
          // Until the bar has been read, go by what the code says.
          const level = heard === undefined ? (isOnAt(song.lanes[lane], bar) ? 0.6 : 0) : s.max ? heard / s.max : 0;
          if (!level) continue;
          const tall = Math.max(dpr, (bandH - (lanes.length > 1 ? dpr : 0)) * (0.35 + 0.65 * level));
          ctx.globalAlpha = 0.35 + 0.5 * level;
          ctx.fillRect(bar * barW, (band + 1) * bandH - tall, barW - gap, tall);
        }
      });
    }
  }

  // ---- the ruler: click to play from there

  private setUpRuler() {
    const { ruler } = this;
    ruler.tabIndex = 0;
    ruler.setAttribute('role', 'slider');
    ruler.setAttribute('aria-label', 'Play from bar');
    ruler.setAttribute('aria-valuemin', '1');
    const barAt = (e: PointerEvent | MouseEvent) => {
      const r = ruler.getBoundingClientRect();
      const bars = this.song?.bars ?? 1;
      return Math.max(0, Math.min(bars - 1, Math.floor(((e.clientX - r.left) / r.width) * bars)));
    };
    ruler.addEventListener('pointermove', (e) => {
      const bar = barAt(e);
      this.hoverLine.style.left = `${(bar / (this.song?.bars ?? 1)) * 100}%`;
      this.hoverLine.classList.add('show');
      ruler.title = this.songMode ? 'Arrange is steering: click a section name there to jump' : `Play from bar ${bar + 1}`;
    });
    ruler.addEventListener('pointerleave', () => this.hoverLine.classList.remove('show'));
    ruler.addEventListener('click', (e) => this.jump(barAt(e)));
    ruler.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!by || !this.song) return;
      e.preventDefault();
      this.jump((Math.floor(this.position()) + by + this.song.bars) % this.song.bars);
    });
  }

  private jump(bar: number) {
    if (!this.songMode) this.host.playFrom(bar);
  }

  private fillRuler(song: Song) {
    this.ruler.replaceChildren();
    this.ruler.setAttribute('aria-valuemax', String(song.bars));
    let last = -Infinity;
    for (const s of song.sections) {
      // Leave out numbers that would run into each other.
      if ((s.from - last) / song.bars < 0.045) continue;
      last = s.from;
      const t = el('span', 'sm-tick', String(Math.floor(s.from) + 1));
      t.style.left = `${(s.from / song.bars) * 100}%`;
      this.ruler.append(t);
    }
  }

  // ---- every frame

  private position(): number {
    const bars = this.song?.bars ?? 1;
    return ((this.host.now() % bars) + bars) % bars;
  }

  private frame(at: number) {
    if (this.songMode !== this.host.isSongMode()) {
      this.songMode = !this.songMode;
      this.reading++;
      this.sounds = [];
      this.render();
      this.listen();
    }
    const { song } = this;
    if (!song || this.root.hidden) return;

    // Colours can change without the song changing, with Harmony colors for one.
    if (at - this.lastColorCheck > 500) {
      this.lastColorCheck = at;
      if (song.lanes.map((_, i) => this.colorOf(i)).join() !== this.colors) this.draw();
    }

    const past = song.drifts && this.host.now() >= song.bars;
    const playing = this.host.isPlaying() && !this.songMode && !past;
    const pos = this.position();
    this.playhead.hidden = !playing;
    if (playing) this.playhead.style.left = `${(pos / song.bars) * 100}%`;
    if (playing || this.onBar) for (const b of this.blocks) b.el.classList.toggle('now', playing && pos >= b.from - 1e-6 && pos < b.to - 1e-6);
    this.onBar = playing;

    const bar = Math.floor(pos);
    const section = song.sections.find((s) => pos < s.to - 1e-6) ?? song.sections[0];
    let where = past && this.host.isPlaying() && !this.songMode ? 'Parts have drifted past the map' : '';
    if (playing && song.bars > 1) {
      where =
        song.form === 'song'
          ? `${section.name} · bar ${bar - Math.floor(section.from) + 1} of ${Math.ceil(section.to - section.from)}`
          : `Bar ${bar + 1} of ${song.bars}`;
      this.ruler.setAttribute('aria-valuenow', String(bar + 1));
    }
    if (this.where.textContent !== where) this.where.textContent = where;
    const length = this.lengthText(song);
    if (this.length.textContent !== length) this.length.textContent = length;
  }

  private lengthText(song: Song): string {
    if (this.songMode) return '';
    if (song.drifts) return `first ${song.bars} bars`;
    const text = song.form === 'song' ? plural(song.bars, 'bar') : `${song.bars}-bar loop`;
    // The tempo is only known once the code has run.
    if (!this.pattern) return text;
    const seconds = Math.round(song.bars / (this.host.cps() || 0.5));
    return `${text} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}

