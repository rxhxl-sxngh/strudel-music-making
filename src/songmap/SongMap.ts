import type { EditorView } from '@codemirror/view';
import { el } from '../dom';
import type { Change } from '../sounds/insert';
import { focusUnlessTouch, isTouch, phoneLayout } from '../touch';
import { applyForm, canLayOut, cellOf, hasCells, newLength, resizeSection, toggleCell } from './edit';
import { forms, sectionTips } from './forms';
import { isOnAt, laneOfHap, readSong, stepAt, type Song, type Step } from './model';
import { SourceMarks } from './sourceMarks';

/*
 * The timeline: the whole song as blocks over time. It is read out of the code
 * and every change is written into the code (edit.ts), so there is nothing to
 * keep in step: typing a mask and clicking a cell are the same thing.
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
  /** Make these edits as one undoable step, and play them soon if the song is playing. */
  apply(changes: Change[]): void;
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const barsText = (from: number, to: number) => {
  const a = Math.floor(from + 1e-6) + 1;
  const b = Math.ceil(to - 1e-6);
  return a >= b ? `bar ${a}` : `bars ${a} to ${b}`;
};

/** Whether the first bars all have the same notes at the same times. */
function sameBars(pattern: Queryable): boolean {
  const bar = (n: number) =>
    pattern
      .queryArc(n, n + 1)
      .filter((h) => h.hasOnset())
      .map((h) => JSON.stringify([(h.whole!.begin.valueOf() - n).toFixed(4), h.value?.s, h.value?.note, h.value?.n, h.value?.freq]))
      .sort()
      .join();
  try {
    const first = bar(0);
    return [1, 2, 3, 4, 5, 6, 7].every((n) => bar(n) === first);
  } catch {
    return true;
  }
}

/** What a click on the timeline refers to: which parts and sections there are. */
const outline = (song: Song | null) => JSON.stringify(song && [song.lanes.map((l) => l.name), song.sections.map((s) => [s.name, s.from, s.to])]);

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
  /** Whether a song that is one bar long, going by the code, plays something else in later bars. Null until it has run. */
  private changes: boolean | null = null;
  private open = localStorage.getItem(STORAGE) === 'open';
  /** The section whose length the buttons change. */
  private chosen = 0;
  /** Something to tell, until the timeline is used again. */
  private notice = '';
  private blocks: Block[] = [];
  private colors = '';
  private lastColorCheck = 0;
  private unmark: number | undefined;
  private editTimer: number | undefined;
  private onBar = false;
  private barShown = -1;

  private toggle = el('button', 'sm-toggle');
  private where = el('span', 'sm-where');
  private length = el('span', 'sm-length');
  private form = el('select', 'sm-form');
  private note = el('p', 'sm-note');
  private tools = el('div', 'sm-tools');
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
    this.root.setAttribute('aria-label', 'Timeline');
    this.root.hidden = true;
    this.marks = new SourceMarks(view, () => this.edited());

    this.toggle.type = 'button';
    this.toggle.addEventListener('click', () => this.setOpen(!this.open));
    this.form.add(new Option('Lay it out as…', '', true, true));
    for (const f of forms) this.form.add(new Option(`${f.name}, ${f.sections.reduce((a, s) => a + s.bars, 0)} bars`, f.id));
    this.form.title = `Turn the loop into a song: parts come and go by section. You can change every cell afterwards.\n\n${forms.map((f) => `${f.name}: ${f.about}`).join('\n')}`;
    this.form.setAttribute('aria-label', 'Lay the song out in a common form');
    this.form.addEventListener('change', () => {
      const form = forms.find((f) => f.id === this.form.value);
      this.form.value = '';
      if (!form || !this.edit((code) => applyForm(code, form) ?? [], false)) return;
      this.chosen = 0;
      this.setOpen(true);
      if (host.isPlaying()) host.playFrom(0);
    });
    const head = el('header', 'sm-head');
    head.append(this.toggle, this.where, this.length, this.form);
    this.setUpRuler();
    this.root.append(head, this.note, this.tools, this.grid);
    new ResizeObserver(() => this.draw()).observe(this.grid);

    this.read(host.getCode());
    const tick = (at: number) => {
      this.frame(at);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Open it where a loop becomes a song. */
  begin() {
    this.setOpen(true);
    // On a phone the open tool that led here covers the lower half of the page.
    this.root.scrollIntoView({ block: phoneLayout?.matches ? 'start' : 'nearest' });
    (this.form.hidden ? this.toggle : this.form).focus({ preventScroll: true });
  }

  say(text: string) {
    this.notice = text;
    this.render();
  }

  private setOpen(open: boolean) {
    this.open = open;
    this.notice = '';
    localStorage.setItem(STORAGE, open ? 'open' : 'closed');
    this.render();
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

  // ---- editing

  /** Change the code in the editor. `sameSong` is for edits that point at a cell of the song on show. */
  private edit(make: (code: string, song: Song) => Change[], sameSong = true): boolean {
    const code = this.host.getCode();
    const song = readSong(code);
    if (!song) {
      this.say("The code has a mistake in it, so the timeline can't change it. Fix that first.");
      return false;
    }
    this.notice = '';
    // The code was edited since it was last played: show that, instead of changing a cell that isn't there.
    if (sameSong && outline(song) !== outline(this.song)) {
      this.read(code);
      return false;
    }
    const changes = make(code, song);
    if (!changes.length) return false;
    this.host.apply(changes);
    this.read(this.host.getCode());
    return true;
  }

  private toggleAt(lane: number, section: number) {
    if (!this.edit((code, song) => toggleCell(code, song, lane, section))) return;
    const { mask, src } = this.song!.lanes[lane];
    this.point([mask ?? src], !phoneLayout?.matches);
    this.unmark = window.setTimeout(() => this.marks.show([]), 2500);
  }

  private resize(bars: number) {
    const i = this.chosen;
    const { from } = this.song!.sections[i];
    const was = this.host.isPlaying() ? this.position() : 0;
    const before = this.song!.bars;
    if (!this.edit((code, song) => resizeSection(code, song, i, bars))) return;
    // Everything after the section moved, and so does the place that is playing.
    const to = this.song!.sections[i].to;
    const oldTo = to - (this.song!.bars - before);
    const at = was < from ? was : was >= oldTo ? was + to - oldTo : Math.min(was, to - 1);
    if (this.host.isPlaying()) this.host.playFrom(Math.floor(at));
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
    if (!this.pattern) this.setChanges(null);
    this.listen();
    this.draw();
  }

  private setChanges(changes: boolean | null) {
    if (changes === this.changes) return;
    this.changes = changes;
    this.render();
  }

  /** Counts what each lane plays in every bar, a few milliseconds at a time. */
  private listen() {
    const { song, pattern } = this;
    if (!song || !pattern) return;
    this.setChanges(song.bars === 1 && !sameBars(pattern));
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
    this.toggle.textContent = `${this.open ? '▾' : '▸'} Timeline`;
    this.toggle.setAttribute('aria-expanded', String(this.open));
    this.toggle.title = this.open ? 'Hide the parts' : 'Show every part on its own line, to switch it on and off by section';
    this.toggle.disabled = looping;
    this.form.hidden = !canLayOut(song) || (song.form === 'song' && !this.open);
    this.note.hidden = !looping && !this.notice;
    if (this.notice) this.note.textContent = this.notice;
    else if (this.changes) this.note.textContent = 'The bars differ, in a way this can\'t draw. It shows sections, and parts that take turns in < >.';
    else this.note.replaceChildren(`${this.changes === false ? 'Every bar is the same. ' : ''}Swap a note for `, el('code', '', '<c2 eb2>'), ' and it takes turns, one per bar.');
    // Sections that the code puts together itself are changed there.
    const via = song.lanes[0].arranged && this.open && !looping ? song.lanes[0].main?.via : undefined;
    if (via && !this.notice) {
      this.note.hidden = false;
      const how = /^(arrange|cat|slowcat)$/.test(via) ? el('code', '', `${via}(…)`) : el('code', '', `.${via}(…)`);
      this.note.replaceChildren('This song gets its sections from ', how, `, so change them in the code. ${isTouch ? 'Tap' : 'Click'} a cell to find its section there.`);
    }
    this.grid.hidden = looping;
    this.blocks = [];
    this.strips = [];
    const focused = this.grid.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.at : undefined;
    this.grid.replaceChildren();
    this.renderTools(song);
    if (looping) return;

    this.grid.append(el('span', 'sm-label sm-muted', 'bar'), this.ruler);
    this.fillRuler(song);

    const isSong = song.form === 'song';
    const sections = this.row(isSong ? 'sections' : 'each bar', 'sm-sections', song.lanes.map((_, i) => i));
    song.sections.forEach((s, i) => {
      const names = s.playing.map((l) => song.lanes[l].name);
      const who = names.length ? `${names.join(', ')} ${names.length === 1 ? 'plays' : 'play'}` : 'nothing plays';
      const src = () => this.song?.sections[i]?.src ?? [];
      if (!isSong) return void this.block(sections, s, s.name, `Bar ${s.name}: ${who}.`, src);
      const again = song.sections.findIndex((x) => x.key === s.key);
      const repeats = again < i ? ` Same parts as ${barsText(song.sections[again].from, song.sections[again].to)}.` : '';
      const b = this.block(sections, s, s.name, `${s.name}, ${barsText(s.from, s.to)}: ${who}.${repeats}`, src, {
        hint: `${sectionTips[s.name] ?? ''}\n${isTouch ? 'Tap' : 'Click'} to go there.`,
        run: () => {
          this.chosen = i;
          if (this.host.isPlaying()) this.jump(s.from);
          if (this.host.isPlaying() || this.open) this.render();
          else this.setOpen(true);
        },
      });
      b.classList.toggle('chosen', this.open && !this.tools.hidden && i === this.chosen);
    });

    if (this.open) song.lanes.forEach((_, i) => this.lane(song, i));
    this.grid.append(this.over);
    this.over.replaceChildren(this.playhead, this.hoverLine);
    if (focused) this.grid.querySelector<HTMLElement>(`[data-at="${focused}"]`)?.focus({ preventScroll: true });
    this.draw();
  }

  /** How long the chosen section lasts. */
  private renderTools(song: Song) {
    this.tools.hidden = !this.open || !song.flexible || !hasCells(song);
    if (this.tools.hidden) return;
    this.chosen = Math.min(this.chosen, song.sections.length - 1);
    const { name, from, to } = song.sections[this.chosen];
    const button = (text: string, by: 0.5 | 2) => {
      const bars = newLength(song, this.chosen, by);
      const b = el('button', 'small', text);
      b.type = 'button';
      b.disabled = bars === null;
      b.title = bars === null ? '' : `Make ${name} ${plural(bars, 'bar')} long`;
      b.addEventListener('click', () => {
        this.resize(bars!);
        // The buttons were made anew; stay on the one that was pressed.
        this.tools.querySelectorAll('button')[by === 2 ? 1 : 0]?.focus({ preventScroll: true });
      });
      return b;
    };
    this.tools.replaceChildren(el('b', '', name), el('span', '', plural(to - from, 'bar')), button('Halve', 0.5), button('Double', 2));
    this.tools.append(el('span', 'sm-muted', `${isTouch ? 'Tap' : 'Click'} a cell to switch a part on or off there.`));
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

  private lane(song: Song, index: number) {
    const lane = song.lanes[index];
    const { name, muted, main } = lane;
    const row = this.row(name, 'sm-lane', [index], () => {
      const src = this.song?.lanes[index]?.src;
      if (src) this.goTo([src]);
    });
    row.classList.toggle('off', muted);
    if (hasCells(song)) return this.cells(row, song, index);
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
      const off = s.off || !isOnAt(lane, s.from);
      const what = off ? 'is silent' : main.kind === 'gate' ? 'plays' : `plays ${s.label}`;
      const b = this.block(row, s, main.kind === 'gate' ? '' : s.label, `${name} ${what}, ${barsText(s.from, s.to)}.`, () => {
        const step = this.song?.lanes[index]?.main?.steps[s.at];
        return step ? [step.src] : [];
      });
      b.classList.toggle('off', off);
    }
  }

  /** One cell per section, to switch the part on or off there. */
  private cells(row: HTMLElement, song: Song, index: number) {
    const lane = song.lanes[index];
    const shared = !lane.copies ? '' : lane.end === null ? ' A list in the code makes these layers, so they can only be switched there.' : ' All layers from this loop are switched together.';
    song.sections.forEach((s, i) => {
      const { on, editable } = cellOf(lane, s);
      const step = lane.main?.kind === 'section' ? stepAt(lane.main, s.from) : null;
      const what = { all: 'plays', some: 'plays in some bars', none: 'is silent' }[on];
      const src = () => {
        const now = this.song?.lanes[index];
        const from = now && (now.gates.find((g) => g.own) ?? now.main);
        return !now ? [] : [from && from.kind !== 'steps' ? stepAt(from, s.from).src : now.src];
      };
      const act = editable ? { hint: `${isTouch ? 'Tap' : 'Click'} to switch it ${on === 'all' ? 'off' : 'on'}.`, run: () => this.toggleAt(index, i) } : undefined;
      const b = this.block(row, s, step?.named && !lane.arranged && on !== 'none' ? step.label : '', `${lane.name} in ${s.name}, ${barsText(s.from, s.to)}: ${what}.${shared}`, src, act);
      b.classList.toggle('off', on === 'none');
      b.classList.toggle('some', on === 'some');
      if (act) b.setAttribute('aria-pressed', { all: 'true', some: 'mixed', none: 'false' }[on]);
    });
  }

  /** A block on a row. Without something of its own to do, a click goes to its code. */
  private block(
    row: HTMLElement,
    { from, to }: { from: number; to: number },
    label: string,
    title: string,
    src: () => [number, number][],
    act = { hint: `${isTouch ? 'Tap' : 'Click'} to see the code.`, run: () => this.goTo(src()) },
  ) {
    const bars = this.song!.bars;
    const b = el('button', 'sm-block');
    b.type = 'button';
    b.append(el('span', 'sm-name', label));
    b.style.left = `${(from / bars) * 100}%`;
    b.style.width = `${((to - from) / bars) * 100}%`;
    b.title = `${title} ${act.hint}`;
    b.setAttribute('aria-label', title);
    b.dataset.at = `${this.strips.length}-${row.childElementCount}`;
    // One Tab stop per row; the arrow keys move along it.
    b.tabIndex = row.querySelector('.sm-block') ? -1 : 0;
    b.addEventListener('focus', () => {
      for (const other of row.querySelectorAll<HTMLElement>('.sm-block')) other.tabIndex = other === b ? 0 : -1;
    });
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && this.point(src()));
    b.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && this.point([]));
    b.addEventListener('click', act.run);
    row.append(b);
    this.blocks.push({ el: b, from, to });
    return b;
  }

  private arrowKeys(e: KeyboardEvent, row: HTMLElement) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by && e.key !== 'Home' && e.key !== 'End') return;
    const all = [...row.querySelectorAll<HTMLElement>('.sm-block')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[i + by];
    if (i < 0 || !next) return;
    e.preventDefault();
    next.focus();
  }

  private point(ranges: [number, number][], reveal = false) {
    clearTimeout(this.unmark);
    this.marks.show(ranges, reveal);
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
    this.grid.querySelectorAll<HTMLElement>('button.sm-label').forEach((l, i) => {
      for (const e of [l, l.nextElementSibling as HTMLElement]) e.style.setProperty('--lane', this.colorOf(i));
    });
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
      ruler.title = `Play from bar ${bar + 1}`;
    });
    ruler.addEventListener('pointerleave', () => this.hoverLine.classList.remove('show'));
    ruler.addEventListener('click', (e) => this.jump(barAt(e)));
    ruler.addEventListener('keydown', (e) => {
      if (!this.song) return;
      const { bars } = this.song;
      const at = Math.floor(this.position());
      const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: bars - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const bar = (to + bars) % bars;
      this.showBar(bar);
      this.jump(bar);
    });
  }

  private showBar(bar: number) {
    this.ruler.setAttribute('aria-valuenow', String(bar + 1));
    this.ruler.setAttribute('aria-valuetext', `bar ${bar + 1} of ${this.song?.bars}`);
  }

  private jump(bar: number) {
    this.host.playFrom(bar);
  }

  private fillRuler(song: Song) {
    this.ruler.replaceChildren();
    this.ruler.setAttribute('aria-valuemax', String(song.bars));
    this.showBar(Math.floor(this.position()));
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

  private position(now = this.host.now()): number {
    const bars = this.song?.bars ?? 1;
    return ((now % bars) + bars) % bars;
  }

  /** The section playing at `now` (in bars), for the stage. Null if the song has none, or has drifted past them. */
  sectionAt(now: number): { name: string; index: number } | null {
    const { song } = this;
    if (!song || song.form !== 'song' || (song.drifts && now >= song.bars)) return null;
    const pos = this.position(now);
    const index = song.sections.findIndex((s) => pos < s.to - 1e-6);
    return index === -1 ? null : { name: song.sections[index].name, index };
  }

  private frame(at: number) {
    const { song } = this;
    if (!song || this.root.hidden) return;

    // Colours can change without the song changing, with Harmony colors for one.
    if (at - this.lastColorCheck > 500) {
      this.lastColorCheck = at;
      if (song.lanes.map((_, i) => this.colorOf(i)).join() !== this.colors) this.draw();
    }

    const past = song.drifts && this.host.now() >= song.bars;
    const playing = this.host.isPlaying() && !past;
    const pos = this.position();
    this.playhead.hidden = !playing;
    if (playing) this.playhead.style.left = `${(pos / song.bars) * 100}%`;
    if (playing || this.onBar) for (const b of this.blocks) b.el.classList.toggle('now', playing && pos >= b.from - 1e-6 && pos < b.to - 1e-6);
    this.onBar = playing;

    const bar = Math.floor(pos);
    const section = song.sections.find((s) => pos < s.to - 1e-6) ?? song.sections[0];
    let where = past && this.host.isPlaying() ? 'Parts have drifted past the timeline' : '';
    if (playing && song.bars > 1) {
      where =
        song.form === 'song'
          ? `${section.name} · bar ${bar - Math.floor(section.from) + 1} of ${Math.ceil(section.to - section.from)}`
          : `Bar ${bar + 1} of ${song.bars}`;
      // While it has the focus, a screen reader would call out every bar that goes by.
      if (bar !== this.barShown && document.activeElement !== this.ruler) this.showBar((this.barShown = bar));
    }
    if (this.where.textContent !== where) this.where.textContent = where;
    const length = this.lengthText(song);
    if (this.length.textContent !== length) this.length.textContent = length;
  }

  private lengthText(song: Song): string {
    if (this.changes && song.bars === 1) return '';
    if (song.drifts) return `first ${song.bars} bars`;
    const text = song.form === 'song' ? plural(song.bars, 'bar') : `${song.bars}-bar loop`;
    // The tempo is only known once the code has run.
    if (!this.pattern) return text;
    const seconds = Math.round(song.bars / (this.host.cps() || 0.5));
    return `${text} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}

