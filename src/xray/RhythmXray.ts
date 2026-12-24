import './xray.css';
import { inWords } from '../mistakes/words';
import { analyze, findMiniStrings, fraction, stringAt, timingCallsAfter, type Box, type MiniString, type Xray } from './model';

/**
 * Rhythm x-ray: a strip under the editor that shows how the "quoted pattern"
 * under your cursor (or mouse) divides one loop. Brackets become nested rows,
 * `*n` becomes repeats, `~` becomes gaps, `<>` shows which branch plays this
 * loop, and a playhead sweeps across while the song plays.
 */

/** The slice of CodeMirror's EditorView this module reads. */
interface ViewLike {
  state: { doc: { toString(): string }; selection: { main: { head: number } } };
  dom: HTMLElement;
  posAtCoords(coords: { x: number; y: number }): number | null;
}

export interface XrayHost {
  getView(): ViewLike | undefined;
  now(): number;
  cps(): number;
  isPlaying(): boolean;
  /** Stage colour of the token at [from, to), in the string whose opening quote is at `quote`. Null if unknown. */
  colorAt(code: string, quote: number, from: number, to: number, cycle: number): string | null;
  /** Select a range of the code in the editor. */
  onSelectRange(from: number, to: number): void;
}

const NEUTRAL = 'var(--ui-muted)';
const COLOR_CHECK_MS = 250;
const ROW = 24;
const STORAGE = 'smm:xray';
const HOVER_DELAY = 350;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

interface Lit {
  node: Element;
  windows: [number, number][];
  on: boolean;
}

export class RhythmXray {
  readonly root: HTMLElement;
  private head = el('div', 'xray-head');
  private srcEl = el('code', 'xray-src');
  private metaEl = el('span', 'xray-meta');
  private loopsEl = el('span', 'xray-loops');
  private body = el('div', 'xray-body');
  private lanes = el('div', 'xray-lanes');
  private playhead = el('div', 'xray-playhead');
  private clock = svg('svg', { class: 'xray-clock', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  private hand = svg('line', { x1: 50, y1: 36, x2: 50, y2: 8, class: 'xray-hand' });
  private detail = el('div', 'xray-detail');
  private notesEl = el('ul', 'xray-notes');
  private empty = el('div', 'xray-empty');

  private lastDoc: unknown;
  private code = '';
  private strings: MiniString[] = [];
  private current: MiniString | null = null;
  private x: Xray | null = null;
  private key = '';
  /** Stage colour of each token, by its offset in the string. */
  private colors = new Map<number, string>();
  private colorsKey = '';
  private colorsCheckedAt = 0;
  private lit: Lit[] = [];
  private pinnedLoop = 0;
  private hoverPos: number | null = null;
  private hoverTimer: number | undefined;
  private boundView: ViewLike | undefined;
  private wasPlaying = false;

  constructor(root: HTMLElement, private host: XrayHost) {
    this.root = root;
    root.classList.add('xray');
    root.classList.toggle('collapsed', localStorage.getItem(STORAGE) === 'collapsed');
    root.closest('.editor-pane')?.classList.add('with-xray');

    const toggle = el('button', 'xray-toggle', '');
    toggle.title = 'Show or hide the rhythm x-ray';
    toggle.addEventListener('click', () => {
      const collapsed = root.classList.toggle('collapsed');
      localStorage.setItem(STORAGE, collapsed ? 'collapsed' : 'open');
      toggle.setAttribute('aria-expanded', String(!collapsed));
    });
    toggle.setAttribute('aria-label', 'Rhythm x-ray');
    toggle.setAttribute('aria-expanded', String(!root.classList.contains('collapsed')));
    const title = el('span', 'xray-title', 'Rhythm x-ray');
    title.title = 'How the "quoted pattern" at your cursor splits one bar';
    this.head.append(toggle, title, this.srcEl, this.metaEl, this.loopsEl);

    this.clock.append(this.hand);
    this.lanes.append(this.playhead);
    this.body.append(this.lanes, this.clock);
    this.empty.innerHTML = 'Click inside a <code>"quoted pattern"</code> in the code to see how it splits the bar.';
    root.append(this.head, this.empty, this.body, this.detail, this.notesEl);
    this.showEmpty(true);

    const frame = () => {
      try {
        this.tick();
      } catch (e) {
        console.warn('rhythm x-ray', e);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private bindHover(view: ViewLike) {
    if (this.boundView === view) return;
    this.boundView = view;
    view.dom.addEventListener('mousemove', (e) => {
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      const s = pos === null ? null : stringAt(this.strings, pos);
      clearTimeout(this.hoverTimer);
      if (!s) return;
      // Wait a moment so sweeping the mouse across the code doesn't flicker the strip.
      this.hoverTimer = window.setTimeout(() => (this.hoverPos = pos), HOVER_DELAY);
    });
    view.dom.addEventListener('mouseleave', () => {
      clearTimeout(this.hoverTimer);
      this.hoverPos = null;
    });
    view.dom.addEventListener('keydown', () => (this.hoverPos = null));
    view.dom.addEventListener('mousedown', () => (this.hoverPos = null));
  }

  private tick() {
    const view = this.host.getView();
    if (!view) return;
    this.bindHover(view);
    if (view.state.doc !== this.lastDoc) {
      this.lastDoc = view.state.doc;
      this.code = view.state.doc.toString();
      this.strings = findMiniStrings(this.code);
      if (this.hoverPos !== null && !stringAt(this.strings, this.hoverPos)) this.hoverPos = null;
    }
    const pos = this.hoverPos ?? view.state.selection.main.head;
    const found = stringAt(this.strings, pos);
    // Keep showing the last pattern while the cursor is elsewhere, but follow its edits.
    if (found) this.current = found;
    else if (this.current) this.current = this.strings.find((s) => s.start === this.current!.start) ?? this.current;

    const playing = this.host.isPlaying();
    if (playing !== this.wasPlaying) {
      this.wasPlaying = playing;
      this.root.classList.toggle('playing', playing);
    }
    const t = playing ? this.host.now() : 0;
    const cycle = playing ? Math.floor(t) : this.pinnedLoop;

    const s = this.current;
    const stringKey = s ? `${s.start}\u0000${s.content}\u0000${cycle}` : '';
    const now = performance.now();
    // Colours also change without an edit (a new run, another colour scheme), so look again now and then.
    if (s && (stringKey !== this.colorsKey || now - this.colorsCheckedAt > COLOR_CHECK_MS)) {
      this.colorsCheckedAt = now;
      const fresh = stringKey !== this.colorsKey ? analyze(s.content, cycle) : this.x;
      this.colorsKey = stringKey;
      this.colors = this.tokenColors(s, fresh, cycle);
    }
    const key = s ? `${s.content}\u0000${cycle}\u0000${found ? 1 : 0}\u0000${this.host.cps().toFixed(3)}\u0000${[...this.colors.values()].join()}` : '';
    if (key !== this.key) {
      this.key = key;
      if (!s) {
        this.showEmpty(true);
        return;
      }
      this.x = analyze(s.content, cycle);
      this.render(this.x, s, !found);
    }
    if (!this.x || this.x.error) return;

    const frac = playing ? t - cycle : -1;
    this.playhead.style.left = `${Math.max(0, frac) * 100}%`;
    this.hand.setAttribute('transform', `rotate(${Math.max(0, frac) * 360} 50 50)`);
    for (const l of this.lit) {
      const on = frac >= 0 && l.windows.some(([a, b]) => frac >= a && frac < b);
      if (on !== l.on) {
        l.on = on;
        l.node.classList.toggle('lit', on);
      }
    }
  }

  private showEmpty(on: boolean) {
    this.root.classList.toggle('empty', on);
    this.empty.hidden = !on;
    this.body.hidden = on;
    this.notesEl.hidden = on;
    this.detail.hidden = on;
    this.loopsEl.hidden = on;
    if (on) {
      this.srcEl.textContent = '';
      this.metaEl.textContent = '';
    }
  }

  private tokenColors(s: MiniString, x: Xray | null, cycle: number) {
    const colors = new Map<number, string>();
    for (const t of x?.tokens ?? []) {
      if (t.rest) continue;
      const at = s.start + 1;
      const c = this.host.colorAt(this.code, s.start, at + t.start, at + t.end, cycle);
      if (c) colors.set(t.start, c);
    }
    return colors;
  }

  /** The colour of the token at this offset in the string. */
  private color(start: number | null | undefined) {
    return this.colors.get(start ?? -1) ?? NEUTRAL;
  }

  private select(range: [number, number]) {
    const s = this.current;
    if (!s) return;
    this.host.onSelectRange(s.start + 1 + range[0], s.start + 1 + range[1]);
  }

  private render(x: Xray, s: MiniString, stale: boolean) {
    this.showEmpty(false);
    this.root.classList.toggle('stale', stale);
    this.lit = [];

    // ---- header: the string with each sound in its color
    this.srcEl.replaceChildren();
    let i = 0;
    const quote = () => this.srcEl.append(el('span', 'xray-quote', '"'));
    quote();
    for (const tok of x.tokens) {
      if (tok.start > i) this.srcEl.append(document.createTextNode(x.content.slice(i, tok.start)));
      const span = el('span', `xray-tok${tok.rest ? ' rest' : ''}`, x.content.slice(tok.start, tok.end));
      span.style.setProperty('--c', this.color(tok.start));
      span.dataset.start = String(tok.start);
      span.dataset.end = String(tok.end);
      this.srcEl.append(span);
      i = Math.max(i, tok.end);
    }
    this.srcEl.append(document.createTextNode(x.content.slice(i)));
    quote();
    this.srcEl.title = 'Click to jump to this pattern in the code';
    this.srcEl.onclick = () => this.select([0, x.content.length]);

    const loopSec = 1 / Math.max(0.01, this.host.cps());
    const playing = this.host.isPlaying();
    const repeat = x.period === 1 ? 'same every bar' : x.period ? `repeats every ${x.period} bars` : 'changes every bar';
    this.metaEl.textContent = x.error ? '' : `${playing ? 'now ' : ''}bar ${x.cycle + 1} · ${repeat}${stale ? ' · last pattern you picked' : ''}`;

    // Loop chips: step through the loops of a pattern that changes, while stopped.
    this.loopsEl.replaceChildren();
    const loops = x.period === 1 ? 0 : Math.min(x.period ?? 4, 8);
    if (!playing && !x.error && loops > 1) {
      for (let k = 0; k < loops; k++) {
        const b = el('button', k === x.cycle % loops ? 'on' : '', String(k + 1));
        b.title = `Show bar ${k + 1}`;
        b.addEventListener('click', () => (this.pinnedLoop = k));
        this.loopsEl.append(b);
      }
    }
    this.loopsEl.hidden = !this.loopsEl.childElementCount;

    if (x.error) {
      this.body.hidden = true;
      this.notesEl.replaceChildren();
      this.detail.hidden = false;
      this.detail.className = 'xray-detail error';
      this.detail.replaceChildren("Can't read this pattern yet. ", ...inWords(x.error));
      return;
    }

    // ---- lanes: ruler, nested boxes, events
    this.lanes.replaceChildren();
    const ruler = el('div', 'xray-ruler');
    for (const g of x.grid) {
      const tick = el('span', '', g === 0 ? '0' : g === 1 ? '1 bar' : fraction(g));
      tick.style.left = `${g * 100}%`;
      tick.classList.toggle('end', g === 1);
      ruler.append(tick);
    }
    ruler.title = `One bar is ${loopSec.toFixed(2)} s at this tempo`;
    this.lanes.append(ruler);

    const tree = el('div', 'xray-tree');
    tree.style.height = `${x.rows * ROW}px`;
    for (const g of x.grid.slice(1, -1)) {
      const line = el('div', 'xray-grid');
      line.style.left = `${g * 100}%`;
      tree.append(line);
    }
    for (const b of x.boxes) tree.append(this.boxEl(b, x, loopSec));
    this.lanes.append(tree);

    // Events, stacked into sub-lanes where they overlap.
    const evRow = el('div', 'xray-events');
    const laneEnds: number[] = [];
    const placed = x.events.map((e) => {
      let lane = laneEnds.findIndex((end) => end <= e.from + 1e-9);
      if (lane < 0) lane = laneEnds.push(0) - 1;
      laneEnds[lane] = e.to;
      return { e, lane };
    });
    const laneCount = Math.max(1, Math.min(laneEnds.length, 6));
    const laneH = Math.max(10, 28 / laneCount);
    evRow.style.height = `${laneCount * laneH + 4}px`;
    evRow.title = 'What actually plays in this bar';
    for (const { e, lane } of placed) {
      if (lane >= laneCount) continue;
      const c = this.color(e.atom);
      const block = el('div', `xray-event${e.onset ? '' : ' held'}`);
      block.style.left = `${e.from * 100}%`;
      block.style.width = `${(e.to - e.from) * 100}%`;
      block.style.top = `${2 + lane * laneH}px`;
      block.style.height = `${laneH - 2}px`;
      block.style.setProperty('--c', c);
      block.title = `${e.label}: starts at ${fraction(e.from) === 'the whole bar' ? '1' : e.from === 0 ? '0' : fraction(e.from)}, lasts ${fraction(e.to - e.from)}${e.onset ? '' : ' (started in an earlier bar)'}`;
      if (laneH >= 14 && e.to - e.from > 0.03) block.textContent = e.label;
      if (e.atom !== null) {
        const atom = e.atom;
        block.addEventListener('click', () => {
          const tok = x.tokens.find((t) => t.start === atom);
          if (tok) this.select([tok.start, tok.end]);
        });
      }
      evRow.append(block);
      this.lit.push({ node: block, windows: [[e.from, e.to]], on: false });
    }
    if (!x.events.length) evRow.append(el('span', 'xray-silent', 'silent this bar'));
    this.lanes.append(evRow, this.playhead);

    // ---- cycle clock
    this.clock.replaceChildren();
    this.clock.append(svg('circle', { cx: 50, cy: 50, r: 40, class: 'xray-face' }));
    const polar = (a: number, r: number) => [50 + r * Math.sin(2 * Math.PI * a), 50 - r * Math.cos(2 * Math.PI * a)];
    for (const g of x.grid.slice(0, -1)) {
      const [x1, y1] = polar(g, 44);
      const [x2, y2] = polar(g, 48);
      this.clock.append(svg('line', { x1, y1, x2, y2, class: 'xray-tick' }));
    }
    for (const { e, lane } of placed) {
      const r = 38 - (lane % 4) * 7;
      const a0 = e.from + 0.004;
      const a1 = Math.max(a0 + 0.004, e.to - 0.004);
      const [x0, y0] = polar(a0, r);
      const [x1, y1] = polar(a1, r);
      const arc = svg('path', {
        d: `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`,
        class: 'xray-arc',
        stroke: this.color(e.atom),
      });
      this.clock.append(arc);
      this.lit.push({ node: arc, windows: [[e.from, e.to]], on: false });
    }
    const center = svg('text', { x: 50, y: 54, class: 'xray-clock-text', 'text-anchor': 'middle' });
    center.textContent = `${x.cycle + 1}`;
    this.clock.append(center, this.hand);

    // ---- notes and warnings
    this.detail.hidden = false;
    this.detail.className = 'xray-detail';
    const calls = timingCallsAfter(this.code, s);
    this.detail.dataset.idle = calls.length
      ? `Heads up: ${calls.map((c) => `.${c}()`).join(', ')} later in the code changes this timing. The x-ray shows the string by itself.`
      : `Hover a box for details. Click one to find it in your code. One bar is ${loopSec.toFixed(2)} s.`;
    this.detail.classList.toggle('warn', calls.length > 0);
    this.detail.textContent = this.detail.dataset.idle;

    this.notesEl.replaceChildren();
    for (const n of x.notes) {
      const li = el('li');
      const head = n.text.startsWith(n.code) ? n.code : '';
      if (head) li.append(el('code', '', head));
      li.append(document.createTextNode(head ? n.text.slice(head.length) : n.text));
      this.notesEl.append(li);
    }
  }

  private boxEl(b: Box, x: Xray, loopSec: number) {
    const node = el('div', `xray-box ${b.kind}${b.copyStart ? ' copy-start' : ''}${b.skipped ? ' skipped' : ''}`);
    node.style.left = `${b.from * 100}%`;
    node.style.width = `${(b.to - b.from) * 100}%`;
    node.style.top = `${b.row * ROW}px`;
    const own = b.kind === 'step' || b.kind === 'chance' || (b.kind === 'slot' && b.hit) ? b.atoms[0] : null;
    node.style.setProperty('--c', this.color(own));
    const label = el('span', '', b.label);
    node.append(label);
    const secs = (b.to - b.from) * loopSec;
    const describe = `${b.title} (${secs < 1 ? `${Math.round(secs * 1000)} ms` : `${secs.toFixed(2)} s`})`;
    node.addEventListener('mouseenter', () => {
      this.detail.textContent = describe;
      this.markSource(b.src, true);
    });
    node.addEventListener('mouseleave', () => {
      this.detail.textContent = this.detail.dataset.idle ?? '';
      this.markSource(b.src, false);
    });
    node.addEventListener('click', () => this.select(b.src));

    // A box glows while one of its sounds is playing inside it.
    const windows = x.events
      .filter((e) => e.atom !== null && b.atoms.includes(e.atom) && e.from < b.to - 1e-9 && e.to > b.from + 1e-9)
      .map((e) => [Math.max(e.from, b.from), Math.min(e.to, b.to)] as [number, number]);
    if (windows.length) this.lit.push({ node, windows, on: false });
    return node;
  }

  private markSource([from, to]: [number, number], on: boolean) {
    for (const span of this.srcEl.querySelectorAll<HTMLElement>('.xray-tok')) {
      const a = Number(span.dataset.start);
      const b = Number(span.dataset.end);
      span.classList.toggle('mark', on && a >= from && b <= to);
    }
  }
}
