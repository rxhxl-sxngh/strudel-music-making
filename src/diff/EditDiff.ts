import { announce } from '../access/announce';
import type { HitList } from '../codelink';
import { diffNotes, isEdit, noteKey, notesOf, summarize, LOOKAHEAD, type Diff, type Identify, type Note } from './model';
import './diff.css';

/*
 * Edit diff on the stage. After a re-run, notes the edit removed stay as
 * struck-out ghosts, new ones get a green outline and altered ones an amber
 * edge, for one loop. A card in the corner says the same in words.
 *
 * It works on top of any view that reports where it drew each event to the
 * HitList: ghosts are fed to the view as extra events, and the marks are drawn
 * over the shapes the view reported.
 */

/** Re-runs closer together than this (dragging a number, say) count as one edit. */
const BURST_MS = 1500;
/** Cycles the marks take to fade once their loop is over. */
const FADE = 0.4;
const COLORS = { added: '#4be08a', removed: '#ff6b6b', altered: '#ffc145' };
const SIGNS = { added: '+', removed: '−', altered: '~' };
const MAX_ROWS = 6;

export interface EditDiffHost {
  /** Position in the song in cycles; 0 when stopped. */
  now(): number;
  cps(): number;
  isPlaying(): boolean;
}

export interface EditDiffOptions {
  host: EditDiffHost;
  /** Positioned element the card is placed in. */
  container: HTMLElement;
  hits: HitList;
  identify: Identify;
  /** Width of the names at the left edge of the view, which the card must not cover. */
  labelsWidth: () => number;
  pitchName: (midi: number) => string;
  /** The ghosts are gone, so lanes that only they used can go too. */
  onGhostsGone: () => void;
}

type Queryable = { queryArc(a: number, b: number): Hap[] };
interface Snapshot {
  code: string;
  cps: number;
  from: number;
  notes: Note[];
}

export class EditDiff {
  private card = document.createElement('section');
  private last: { pattern: Queryable; code: string; cps: number } | null = null;
  private before: Snapshot | null = null;
  private from = 0;
  private evaluatedAt = -Infinity;
  private active: Diff | null = null;
  private ghosts = new Set<unknown>();
  private marks = new Map<string, 'added' | 'altered'>();
  /** When lanes only removed notes used can go: once the last of the old version has scrolled away. */
  private dropLanesAfter: number | null = null;
  private labels = 0;
  private keys = new WeakMap<Hap, string>();

  constructor(private opts: EditDiffOptions) {
    this.card.className = 'edit-diff';
    this.card.setAttribute('aria-label', 'What your last edit changed');
    this.card.hidden = true;
    opts.container.append(this.card);
  }

  /** Call before the new pattern replaces the old one, while mute and solo still describe the old one. */
  beforeSwap() {
    const { host, identify } = this.opts;
    this.from = host.isPlaying() ? Math.max(host.now(), 0) : 0;
    const b = this.before;
    const sameBurst = performance.now() - this.evaluatedAt < BURST_MS;
    if (sameBurst && b && this.from >= b.from && this.from - b.from < LOOKAHEAD / 2) return;
    this.before = null;
    if (!this.last) return;
    try {
      this.before = {
        code: this.last.code,
        cps: this.last.cps,
        from: this.from,
        notes: notesOf(this.last.pattern, this.from, this.from + LOOKAHEAD, identify),
      };
    } catch (e) {
      console.warn('edit diff: could not read the previous version', e);
    }
  }

  afterEval({ code, pattern }: { code: string; pattern: Queryable }) {
    const { host, identify } = this.opts;
    const b = this.before;
    this.evaluatedAt = performance.now();
    this.last = { pattern, code, cps: host.cps() };
    this.clear();
    if (!b || b.code === code) return;
    // Compare the stretch both sides cover.
    const until = b.from + LOOKAHEAD;
    let diff: Diff;
    try {
      const inRange = b.notes.filter((n) => n.at < until);
      diff = diffNotes(inRange, notesOf(pattern, this.from, until, identify), this.from);
    } catch (e) {
      console.warn('edit diff: could not read the new version', e);
      return;
    }
    if (!isEdit(b.code, code, diff)) return;
    this.active = diff;
    this.ghosts = new Set(diff.removed.map((n) => n.hap));
    for (const a of diff.altered) this.marks.set(a.note.key, 'altered');
    for (const n of diff.added) this.marks.set(n.key, 'added');
    const playing = new Set(notesOf(pattern, this.from, until, identify).map((n) => n.lane));
    if (diff.removed.some((n) => !playing.has(n.lane))) this.dropLanesAfter = this.from;
    this.renderCard(diff, b.cps, host.cps());
  }

  /** True for a removed note that is only shown as a ghost. */
  isGhost(hap: unknown): boolean {
    return this.ghosts.has(hap);
  }

  /** Adds ghosts and marks to a view. */
  wrap(paint: Painter): Painter {
    return (ctx, time, haps, drawTime) => {
      this.clearOfLabels();
      if (this.dropLanesAfter !== null && time > this.dropLanesAfter + Math.abs(drawTime[0]) + 1) {
        this.dropLanesAfter = null;
        this.opts.onGhostsGone();
      }
      const diff = this.active;
      if (!diff) return paint(ctx, time, haps, drawTime);
      const alpha = 1 - Math.max(0, time - diff.to) / FADE;
      if (alpha <= 0) {
        this.active = null;
        this.ghosts.clear();
        this.marks.clear();
        this.card.classList.add('folded');
        this.card.querySelector('.edit-diff-head')?.setAttribute('aria-expanded', 'false');
        return paint(ctx, time, haps, drawTime);
      }
      const ghosts = diff.removed.filter((n) => n.at < time + drawTime[1]).map((n) => n.hap);
      paint(ctx, time, ghosts.length ? [...haps, ...ghosts] : haps, drawTime);
      this.drawMarks(ctx, Math.min(alpha, 1));
      // A ghost has no code behind it any more, so it can't be hovered or clicked.
      if (ghosts.length) this.opts.hits.remove((hap) => this.ghosts.has(hap));
    };
  }

  /** Keeps the card beside the lane names of whatever view is showing. */
  private clearOfLabels() {
    const width = Math.ceil(this.opts.labelsWidth());
    if (width === this.labels) return;
    this.labels = width;
    this.card.style.setProperty('--labels', `${width}px`);
  }

  private clear() {
    this.active = null;
    this.ghosts.clear();
    this.marks.clear();
    this.dropLanesAfter = null;
    this.card.hidden = true;
  }

  private markOf(hap: Hap): 'added' | 'removed' | 'altered' | undefined {
    if (this.ghosts.has(hap)) return 'removed';
    if (!hap.whole) return undefined;
    let key = this.keys.get(hap);
    if (key === undefined) this.keys.set(hap, (key = noteKey(hap, this.opts.identify)));
    return this.marks.get(key);
  }

  private drawMarks(ctx: CanvasRenderingContext2D, alpha: number) {
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const { hap, shape } of this.opts.hits.shapes()) {
      const mark = this.markOf(hap as unknown as Hap);
      if (!mark) continue;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ctx.fillStyle = COLORS[mark];
      ctx.lineWidth = 2 * dpr;
      ctx.shadowBlur = 0;
      ctx.setLineDash(mark === 'removed' ? [4 * dpr, 3 * dpr] : []);
      if (shape.kind === 'arc') {
        const { cx, cy, r, thickness, a0, a1 } = shape;
        const at = mark === 'added' ? r + thickness / 2 : mark === 'altered' ? r - thickness / 2 : r;
        // A removed note is struck through its middle; a new one is edged outside, an altered one inside.
        ctx.setLineDash([]);
        ctx.lineWidth = 3 * dpr;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(at, 0), a0, a1);
        ctx.stroke();
        continue;
      }
      const { x, y, w, h } = shape;
      if (mark === 'altered') {
        ctx.fillRect(x, y + h, w, 3 * dpr);
        continue;
      }
      if (mark === 'added') {
        ctx.shadowColor = COLORS.added;
        ctx.shadowBlur = 10 * dpr;
      }
      ctx.strokeRect(x, y, w, h);
      ctx.shadowBlur = 0;
      ctx.setLineDash([]);
      if (mark === 'removed') {
        ctx.globalAlpha = alpha * 0.18;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(x - 3 * dpr, y + h / 2);
        ctx.lineTo(x + w + 3 * dpr, y + h / 2);
        ctx.stroke();
      } else if (w > 14 * dpr && h > 14 * dpr) {
        ctx.fillStyle = '#06180d';
        ctx.font = `700 ${13 * dpr}px ui-monospace, monospace`;
        ctx.fillText('+', x + 8 * dpr, y + 9 * dpr);
      }
    }
    ctx.restore();
  }

  private renderCard(diff: Diff, cpsBefore: number, cpsAfter: number) {
    const rows = summarize(diff, this.opts.pitchName);
    const el = (tag: string, cls: string, text = '') => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      return e;
    };
    const head = el('button', 'edit-diff-head') as HTMLButtonElement;
    head.type = 'button';
    head.title = 'Show or hide what your last edit changed';
    head.append(el('span', 'edit-diff-title', 'Your edit'));
    for (const kind of ['added', 'removed', 'altered'] as const) {
      const n = diff[kind].length;
      if (n) head.append(el('b', kind, `${SIGNS[kind]}${n}`));
    }
    const fold = (folded: boolean) => {
      this.card.classList.toggle('folded', folded);
      head.setAttribute('aria-expanded', String(!folded));
    };
    head.addEventListener('click', () => fold(!this.card.classList.contains('folded')));
    const words = { added: 'new', removed: 'gone', altered: 'changed' };
    const counts = (['added', 'removed', 'altered'] as const).filter((k) => diff[k].length).map((k) => `${diff[k].length} ${words[k]}`);
    const said = `Your edit: ${counts.length ? `notes ${counts.join(', ')}` : 'no change to the notes'}`;
    head.setAttribute('aria-label', said);
    announce('edit', `${said}.`);

    const list = el('ul', 'edit-diff-rows');
    for (const r of rows.slice(0, MAX_ROWS)) {
      const li = el('li', r.kind);
      li.append(el('span', 'sign', SIGNS[r.kind]), el('code', '', r.name), el('span', 'count', `×${r.count}`));
      if (r.detail) li.append(el('span', 'detail', r.detail));
      list.append(li);
    }
    if (rows.length > MAX_ROWS) list.append(el('li', 'more', `and ${rows.length - MAX_ROWS} more`));
    const tempo = Math.abs(cpsAfter - cpsBefore) > 1e-6;
    if (tempo) {
      const perMin = (cps: number) => Math.round(cps * 600) / 10;
      const li = el('li', 'altered');
      li.append(
        el('span', 'sign', SIGNS.altered),
        el('span', '', cpsAfter > cpsBefore ? 'faster' : 'slower'),
        el('span', 'detail', `${perMin(cpsBefore)} → ${perMin(cpsAfter)} loops a minute`),
      );
      list.append(li);
    }

    const wait = Math.floor(diff.to - 1) - Math.floor(diff.from);
    let note = 'For the next bar: green is new, struck out is gone, amber plays differently.';
    if (!rows.length) note = tempo ? 'The notes are the same.' : `No change to the notes in the next ${LOOKAHEAD} loops.`;
    else if (diff.to - diff.from > 1) note = `You will hear it ${wait <= 0 ? 'later in this loop' : wait === 1 ? 'in the next loop' : `${wait} loops from now`}.`;
    this.card.replaceChildren(head, list, el('p', 'edit-diff-note', note));
    // On a phone the stage is too small for the whole list; a tap opens it.
    const { clientWidth, clientHeight } = this.opts.container;
    fold(clientHeight < 220 || clientWidth < 480);
    this.card.hidden = false;
  }
}
