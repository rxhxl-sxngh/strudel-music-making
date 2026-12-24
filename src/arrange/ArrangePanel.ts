import { Pattern } from '@strudel/core';
import { withSongLine } from '../songmap/songLine';
import {
  barsToMini,
  guessRole,
  nameFromHaps,
  roleLabels,
  sectionEnergy,
  sectionTips,
  templates,
  type Layer,
  type Section,
  type Template,
} from './model';

const STORAGE = 'smm:arrange';

interface Saved {
  enabled: boolean;
  templateId: string;
  sections: Section[];
  cells: Record<string, boolean[]>;
  edited: Record<string, boolean>;
}

/** A stretch of playback: from cycle `from`, the song is at `bar` and wraps inside [lo, hi). */
interface Segment {
  from: number;
  bar: number;
  lo: number;
  hi: number;
}

export interface ArrangeHost {
  now(): number;
  isPlaying(): boolean;
  getCode(): string;
  setCode(code: string): void;
  evaluate(): void;
  /** The colour the rest of the app gives the block that this event came from. */
  blockColor(hap: Hap): string | undefined;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * Song mode: lays the loop out as a song. Each `$:` (or named) block becomes
 * a row, each section a column, and a cell says whether that part plays
 * there. Changes apply on the next bar without re-evaluating the code.
 */
/** Strudel's untouched Pattern.prototype.p, kept so each evaluation wraps it afresh. */
let originalP: ((this: any, id: unknown) => any) | undefined;

export class ArrangePanel {
  readonly root = el('div', 'arr');
  private state: Saved;
  private layers: Layer[] = [];
  private pending: Layer[] = [];
  /** Colour of each row, by layer key. */
  private colors = new Map<string, string>();
  private samples = new Map<string, Hap>();
  private segments: Segment[] = [{ from: 0, bar: 0, lo: 0, hi: 1 }];
  private loopSection: number | null = null;
  private grid = el('div', 'arr-grid');
  private posEl = el('span', 'arr-pos');
  private tipEl = el('p', 'arr-tip');
  private playhead = el('div', 'arr-playhead');
  private toggle = document.createElement('input');
  private templateSelect = document.createElement('select');
  private headerEls: HTMLElement[] = [];
  /** A message that stays in the tip line until the next change. */
  private notice: string | null = null;

  constructor(private host: ArrangeHost) {
    this.state = this.load();
    this.resetSegments(0);
    this.buildChrome();
    this.render();
    const tick = () => {
      this.updatePlayhead();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ---- hooks for the REPL

  /** Wraps Strudel's `.p()` (what `$:` and `name:` compile to) so each block can be switched per section. */
  beforeEval = () => {
    // Wrap Strudel's own .p once, not the wrapper from the previous evaluation.
    const original = (originalP ??= Pattern.prototype.p);
    const pending: Layer[] = (this.pending = []);
    this.samples.clear();
    const seen = new Map<string, number>();
    const self = this;
    Pattern.prototype.p = function (this: any, id: unknown) {
      if (typeof id !== 'string' || id.startsWith('_') || id.endsWith('_')) return original.call(this, id);
      let haps: Hap[] = [];
      try {
        haps = this.queryArc(0, 4).filter((h: Hap) => h.hasOnset());
      } catch {
        // Some patterns can't be queried outside the scheduler; they still play.
      }
      const named = !id.includes('$');
      const base = named ? id.replace(/^S/, '') || id : nameFromHaps(haps);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const key = n > 1 ? `${base} ${n}` : base;
      pending.push({ key, label: key, role: guessRole(base, haps), density: haps.length / 4 });
      if (haps.length) self.samples.set(key, haps[0]);
      const masked = this.filterHaps((h: Hap) => self.plays(key, (h.whole ?? h.part).begin.valueOf()));
      return original.call(masked, id);
    };
  };

  afterEval = () => {
    this.layers = this.pending;
    this.colors.clear();
    for (const [key, hap] of this.samples) {
      const color = this.host.blockColor(hap);
      if (color) this.colors.set(key, color);
    }
    for (const layer of this.layers) if (!this.state.cells[layer.key]) this.fillFromTemplate(layer);
    this.save();
    this.render();
  };

  onToggle = (started: boolean) => {
    if (started) this.resetSegments(0);
  };

  // ---- timeline

  private get total() {
    return this.state.sections.reduce((a, s) => a + s.bars, 0) || 1;
  }

  private sectionStart(i: number) {
    return this.state.sections.slice(0, i).reduce((a, s) => a + s.bars, 0);
  }

  private resetSegments(from: number, bar = 0) {
    const lo = this.loopSection === null ? 0 : this.sectionStart(this.loopSection);
    const hi = this.loopSection === null ? this.total : lo + this.state.sections[this.loopSection].bars;
    this.segments = [{ from, bar: bar >= lo && bar < hi ? bar : lo, lo, hi }];
  }

  private songBar(cycle: number): number {
    const bar = Math.floor(cycle + 1e-6);
    let seg = this.segments[0];
    for (const s of this.segments) if (s.from <= bar) seg = s;
    return seg.lo + mod(seg.bar + (bar - seg.from) - seg.lo, seg.hi - seg.lo);
  }

  private sectionAt(bar: number): number {
    let start = 0;
    for (let i = 0; i < this.state.sections.length; i++) {
      start += this.state.sections[i].bars;
      if (bar < start) return i;
    }
    return this.state.sections.length - 1;
  }

  /** Change course at the next bar line, keeping what is scheduled for this one. */
  private schedule(bar: number) {
    const from = Math.floor(this.host.now()) + 1;
    const keep = this.segments.filter((s) => s.from < from);
    const prev = keep.length ? keep : [this.segments[0]];
    this.resetSegments(from, bar);
    this.segments = [...prev.slice(-2), ...this.segments];
  }

  get isOn() {
    return this.state.enabled;
  }

  /** Leave song mode, so a song that was just loaded plays as written. */
  turnOff() {
    if (!this.state.enabled) return;
    this.state.enabled = false;
    this.save();
    this.render();
  }

  plays(key: string, cycle: number): boolean {
    if (!this.state.enabled) return true;
    const row = this.state.cells[key];
    if (!row) return true;
    return row[this.sectionAt(this.songBar(cycle))] ?? true;
  }

  // ---- state

  private template(): Template {
    return templates.find((t) => t.id === this.state.templateId) ?? templates[0];
  }

  private load(): Saved {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE) ?? '');
      if (saved && Array.isArray(saved.sections)) return saved;
    } catch {
      // fall through to defaults
    }
    return this.fromTemplate(templates[0], false);
  }

  private save() {
    localStorage.setItem(STORAGE, JSON.stringify(this.state));
  }

  private fromTemplate(t: Template, enabled: boolean): Saved {
    return {
      enabled,
      templateId: t.id,
      sections: t.sections.map(({ name, bars, energy }) => ({ name, bars, energy })),
      cells: {},
      edited: {},
    };
  }

  /** The template's suggestion for a layer, by its role. */
  private fillFromTemplate(layer: Layer) {
    const t = this.template();
    this.state.cells[layer.key] = this.state.sections.map((_, i) => {
      const spec = t.sections[i];
      return spec ? spec.roles.includes(layer.role) : true;
    });
  }

  /** Switch to a song form by id, e.g. the one a starter song suggests. Song mode stays as it was. */
  useForm(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    this.notice = null;
    this.applyTemplate(t);
  }

  private applyTemplate(t: Template) {
    this.state = { ...this.fromTemplate(t, this.state.enabled) };
    this.loopSection = null;
    for (const layer of this.layers) this.fillFromTemplate(layer);
    this.resetSegments(this.host.isPlaying() ? Math.floor(this.host.now()) + 1 : 0);
    this.save();
    this.render();
  }

  // ---- UI

  private buildChrome() {
    const bar = el('div', 'arr-bar');

    const sw = el('label', 'switch');
    this.toggle.type = 'checkbox';
    this.toggle.checked = this.state.enabled;
    this.toggle.addEventListener('change', () => {
      this.notice = null;
      this.state.enabled = this.toggle.checked;
      if (this.state.enabled && this.host.isPlaying()) this.schedule(0);
      this.save();
      this.render();
    });
    sw.append(this.toggle, el('span', '', 'Song mode'));
    sw.title = 'Off: everything loops. On: parts come and go by section.';

    for (const t of templates) this.templateSelect.add(new Option(t.name, t.id, false, t.id === this.state.templateId));
    this.templateSelect.title = 'Start from the shape of a common song form';
    this.templateSelect.addEventListener('change', () => {
      const t = templates.find((x) => x.id === this.templateSelect.value);
      this.notice = null;
      if (t) this.applyTemplate(t);
    });
    const form = el('label', 'field');
    form.append(el('span', '', 'Form'), this.templateSelect);

    const write = el('button', 'small', 'Write into code');
    write.title = 'Turn this arrangement into .mask() calls in your code';
    write.addEventListener('click', () => this.writeIntoCode());

    bar.append(sw, form, this.posEl, write);
    this.root.append(bar, this.grid, this.tipEl);
  }

  private render() {
    const { sections, cells } = this.state;
    this.root.classList.toggle('off', !this.state.enabled);
    this.toggle.checked = this.state.enabled;
    this.templateSelect.value = this.state.templateId;
    this.tipEl.textContent = this.notice ?? this.template().blurb;
    this.grid.replaceChildren();
    this.grid.style.gridTemplateColumns = `var(--arr-head, 8.5rem) ${sections.map((s) => `minmax(var(--arr-col, 2.6rem), ${s.bars}fr)`).join(' ')}`;

    // energy row
    const legend = el('div', 'arr-rowhead arr-energy-label');
    legend.innerHTML = 'Energy<span><i class="sw-mine"></i>yours <i class="sw-ref"></i>usual</span>';
    this.grid.append(legend);
    this.grid.append(this.energySvg());

    // section headers
    this.grid.append(el('div', 'arr-rowhead arr-hint', this.layers.length ? 'Click a name to jump' : ''));
    this.headerEls = sections.map((s, i) => {
      const h = el('div', 'arr-section');
      h.classList.toggle('looping', this.loopSection === i);
      h.title = sectionTips[s.name] ?? '';
      const name = el('button', 'arr-name', s.name);
      name.title = `Jump to ${s.name} at the next bar. ${sectionTips[s.name] ?? ''}`;
      name.addEventListener('click', () => {
        if (!this.state.enabled) {
          this.state.enabled = true;
          this.save();
        }
        this.schedule(this.sectionStart(i));
        this.render();
      });
      const meta = el('div', 'arr-meta');
      const less = el('button', 'tiny', '−');
      less.title = 'Halve the length';
      less.addEventListener('click', () => this.resize(i, Math.max(1, s.bars / 2)));
      const more = el('button', 'tiny', '+');
      more.title = 'Double the length';
      more.addEventListener('click', () => this.resize(i, Math.min(64, s.bars * 2)));
      const loop = el('button', 'tiny loop', '⟲');
      loop.title = 'Loop this section while you work on it';
      loop.addEventListener('click', () => {
        this.loopSection = this.loopSection === i ? null : i;
        if (!this.state.enabled) this.state.enabled = true;
        this.schedule(this.loopSection === null ? this.songBar(this.host.now() + 1) : this.sectionStart(i));
        this.save();
        this.render();
      });
      const len = el('span', 'arr-len', String(s.bars));
      len.title = `${s.bars} bars`;
      meta.append(less, len, more, loop);
      h.append(name, meta);
      this.grid.append(h);
      return h;
    });

    // layer rows
    if (!this.layers.length) {
      const empty = el('div', 'arr-empty');
      empty.style.gridColumn = '1 / -1';
      empty.innerHTML =
        'Press <b>▶ Play</b> and each block of your code shows up here as a row. Name blocks like <code>drums: s("bd*4")</code> to keep the rows readable.';
      this.grid.append(empty);
    }
    for (const layer of this.layers) {
      const head = el('div', 'arr-rowhead');
      const role = el('span', `role role-${layer.role}`, roleLabels[layer.role]);
      const color = this.colors.get(layer.key);
      if (color) role.style.setProperty('--role', color);
      head.append(el('span', 'arr-layer', layer.label), role);
      this.grid.append(head);
      const row = cells[layer.key] ?? [];
      sections.forEach((_, i) => {
        const on = row[i] ?? true;
        const cell = el('button', `arr-cell role-${layer.role}`);
        cell.classList.toggle('on', on);
        if (color) cell.style.setProperty('--role', color);
        cell.setAttribute('aria-pressed', String(on));
        cell.title = `${layer.label} in ${sections[i].name}: ${on ? 'playing' : 'silent'}`;
        cell.addEventListener('click', () => {
          const r = (this.state.cells[layer.key] ??= sections.map(() => true));
          r[i] = !(r[i] ?? true);
          this.state.edited[layer.key] = true;
          if (!this.state.enabled) this.state.enabled = true;
          this.save();
          this.render();
        });
        this.grid.append(cell);
      });
    }

    // Positioned by hand in updatePlayhead; a grid item here would push the cells around.
    this.grid.append(this.playhead);
    this.updatePlayhead();
  }

  private resize(i: number, bars: number) {
    const now = this.songBar(this.host.now());
    this.state.sections[i].bars = Math.round(bars);
    this.save();
    this.resetSegments(this.host.isPlaying() ? Math.floor(this.host.now()) + 1 : 0, Math.min(now + 1, this.total - 1));
    this.render();
  }

  private energySvg(): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.classList.add('arr-energy');
    svg.style.gridColumn = '2 / -1';
    const total = this.total;
    svg.setAttribute('viewBox', `0 0 ${total} 100`);
    svg.setAttribute('preserveAspectRatio', 'none');

    const step = (values: number[]) => {
      let x = 0;
      let d = '';
      values.forEach((v, i) => {
        const y = 96 - v * 88;
        d += `${i ? 'L' : 'M'}${x},${y} `;
        x += this.state.sections[i].bars;
        d += `L${x},${y} `;
      });
      return d;
    };
    const mine = this.state.sections.map((_, i) =>
      sectionEnergy(this.layers, (l) => this.state.cells[l.key]?.[i] ?? true),
    );
    const area = document.createElementNS(ns, 'path');
    area.setAttribute('d', `${step(mine)} L${total},100 L0,100 Z`);
    area.setAttribute('class', 'mine');
    const ref = document.createElementNS(ns, 'path');
    ref.setAttribute('d', step(this.state.sections.map((s) => s.energy)));
    ref.setAttribute('class', 'ref');
    ref.setAttribute('vector-effect', 'non-scaling-stroke');
    const title = document.createElementNS(ns, 'title');
    title.textContent = 'Filled: the energy of your arrangement. Dashed: the usual shape for this form.';
    svg.append(title, area, ref);
    return svg;
  }

  /** Runs every frame, so it touches the page only when something moved. */
  private updatePlayhead() {
    if (!this.root.isConnected) return;
    const playing = this.host.isPlaying();
    const live = playing && this.state.enabled;
    const now = this.host.now();
    const bar = this.songBar(now) + mod(now, 1);
    const i = this.sectionAt(Math.floor(bar));
    const s = this.state.sections[i];
    // Reading positions makes the browser finish its layout first, so only do it for a line you can see.
    if (live && this.headerEls.length) {
      const first = this.headerEls[0];
      const last = this.headerEls[this.headerEls.length - 1];
      const x0 = first.offsetLeft;
      const x1 = last.offsetLeft + last.offsetWidth;
      // Place by section so the line matches the columns even with minimum widths.
      const h = this.headerEls[i];
      const within = s ? (bar - this.sectionStart(i)) / s.bars : 0;
      this.playhead.style.left = `${h ? h.offsetLeft + within * h.offsetWidth : x0 + (bar / this.total) * (x1 - x0)}px`;
    }
    if (this.playhead.hidden === live) this.playhead.hidden = !live;
    this.headerEls.forEach((h, j) => h.classList.toggle('current', live && i === j));
    const text = !this.state.enabled
      ? 'Loop mode: everything plays'
      : playing
        ? `Bar ${Math.floor(bar) + 1} of ${this.total} · ${s?.name ?? ''}${this.loopSection !== null ? ' (looping)' : ''}`
        : `${this.total} bars`;
    if (this.posEl.textContent !== text) this.posEl.textContent = text;
  }

  // ---- writing the arrangement into code

  private writeIntoCode() {
    if (!this.layers.length) {
      this.flash('Press Play first so the layers are known.');
      return;
    }
    const result = writeMasks(
      this.host.getCode(),
      this.layers.map((l) => {
        const row = this.state.cells[l.key] ?? [];
        const bars: boolean[] = [];
        this.state.sections.forEach((s, i) => {
          for (let b = 0; b < s.bars; b++) bars.push(row[i] ?? true);
        });
        return bars;
      }),
    );
    if (!result) {
      this.flash("Couldn't match the rows to blocks in your code. Make sure each part starts with $: or name: at the start of a line.");
      return;
    }
    // Masks can't hold the section names, so a comment does; the song map reads it.
    this.host.setCode(withSongLine(result, this.state.sections));
    this.state.enabled = false;
    this.loopSection = null;
    this.save();
    this.render();
    if (this.host.isPlaying()) this.host.evaluate();
    this.flash('Written as .mask("<…>") on each block. Song mode is off now because the code carries the arrangement. 1 is play, 0 is silent, !8 repeats for 8 bars. The song map above shows it.');
  }

  private flash(text: string) {
    this.notice = text;
    this.tipEl.textContent = text;
    this.tipEl.classList.add('flash');
    setTimeout(() => this.tipEl.classList.remove('flash'), 400);
  }
}

const BLOCK = /^([A-Za-z_$][\w$]*)\s*:(?!:)/;
const MASK_LINE = /^\s*\.mask\("<[01! ]+>"\)\s*$/;

/**
 * Appends `.mask("<1!8 0!8 …>")` to each top-level `$:`/`name:` block, in
 * order. Returns null if the blocks in the code don't line up with `masks`.
 */
export function writeMasks(code: string, masks: boolean[][]): string | null {
  const lines = code.split('\n');
  const starts: number[] = [];
  lines.forEach((line, i) => {
    const m = line.match(BLOCK);
    if (m && !m[1].startsWith('_') && !m[1].endsWith('_')) starts.push(i);
  });
  if (starts.length !== masks.length) return null;

  const isContinuation = (line: string) => /^\s/.test(line) || /^[.)\]}]/.test(line) || line.trim() === '' || line.startsWith('//');
  // Work bottom-up so earlier line numbers stay valid.
  for (let b = starts.length - 1; b >= 0; b--) {
    let end = starts[b];
    const limit = b + 1 < starts.length ? starts[b + 1] : lines.length;
    for (let i = starts[b] + 1; i < limit && isContinuation(lines[i]); i++) end = i;
    while (end > starts[b] && (lines[end].trim() === '' || lines[end].trim().startsWith('//'))) end--;
    const mask = `  .mask("${barsToMini(masks[b])}")`;
    const always = masks[b].every(Boolean);
    if (always) {
      // Plays everywhere: no mask needed, and drop one written earlier.
      if (MASK_LINE.test(lines[end])) lines.splice(end, 1);
      continue;
    }
    if (MASK_LINE.test(lines[end])) {
      lines[end] = mask;
      continue;
    }
    lines[end] = lines[end].replace(/;\s*$/, '');
    lines.splice(end + 1, 0, mask);
  }
  return lines.join('\n');
}
