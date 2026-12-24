import { highlightingFor, ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { highlightTree } from '@lezer/highlight';
import type { CodeLink } from '../codelink';
import { filmLayout, filmSize, wrapCode, type Box, type CodeRow } from './filmLayout';

/*
 * The picture that goes into a video: the stage as it is on screen, with the
 * live code painted next to it (the editor is a web page, which can't be
 * filmed). The controls and chips are left out.
 */

const CODE_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const LINE = 1.5;
/** Text size as a share of the picture's shorter side. */
const LARGEST = 1 / 36;
const SMALLEST = 1 / 50;
const MAX_ROWS = 400;
/** Faster than this and the encoder would only throw frames away. */
const FRAME_MS = 1000 / 30 - 4;

interface Page {
  doc: Text;
  rows: CodeRow[];
  size: number;
  /** Width of one character. */
  char: number;
  text: HTMLCanvasElement;
}

export class Film {
  readonly canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private page: Page | null = null;
  private colors = new Map<string, string>();
  /** Where the code is scrolled to: wanted, as a share of the way down, and shown, in pixels of the picture. */
  private want = 0;
  private scroll = 0;
  private doc: Text;
  private last = -Infinity;
  /** When each sounding piece of code was first seen, for its pop. */
  private lit = new Map<string, number>();

  constructor(
    private view: EditorView,
    private link: CodeLink,
    short: number,
  ) {
    [this.canvas.width, this.canvas.height] = filmSize(innerHeight > innerWidth, short);
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.doc = view.state.doc;
    document.addEventListener('scroll', this.onScroll, true);
    for (let e: Element | null = view.scrollDOM; e; e = e.parentElement) this.readScroll(e);
  }

  close() {
    document.removeEventListener('scroll', this.onScroll, true);
  }

  private onScroll = (e: Event) => {
    if (e.target instanceof Element && e.target.contains(this.view.contentDOM)) this.readScroll(e.target);
  };

  /** The video scrolls along with the editor. Read on scrolling only, since it makes the browser lay out the page. */
  private readScroll(e: Element) {
    const room = e.scrollHeight - e.clientHeight;
    if (room > 4 && getComputedStyle(e).overflowY !== 'visible') this.want = e.scrollTop / room;
  }

  draw(stage: HTMLCanvasElement, size: { w: number; h: number; inset: number }, withCode: boolean, now: number) {
    if (now - this.last < FRAME_MS) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { ctx } = this;
    const { width: W, height: H } = this.canvas;
    const layout = filmLayout(W, H, size, withCode);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, W, H);
    const s = layout.stage;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(stage, s.x, s.y, s.w, s.h);
    if (layout.code) this.code(layout.code, now, dt);
  }

  private code(box: Box, now: number, dt: number) {
    const { ctx } = this;
    const { width: W, height: H } = this.canvas;
    const portrait = H > W;

    // the shade behind the code, as on screen
    const shade = portrait ? ctx.createLinearGradient(0, box.y - H * 0.06, 0, box.y + H * 0.05) : ctx.createLinearGradient(0, 0, box.x + box.w + W * 0.03, 0);
    shade.addColorStop(portrait ? 1 : 0, 'rgba(5, 6, 13, 0.84)');
    if (!portrait) shade.addColorStop(0.6, 'rgba(5, 6, 13, 0.8)');
    shade.addColorStop(portrait ? 0 : 1, 'rgba(5, 6, 13, 0)');
    ctx.fillStyle = shade;
    if (portrait) ctx.fillRect(0, box.y - H * 0.06, W, H);
    else ctx.fillRect(0, 0, box.x + box.w + W * 0.03, H);

    const page = this.layOut(box);
    const step = page.size * LINE;
    const room = Math.max(0, page.rows.length * step - box.h);
    const { state } = this.view;
    const caret = state.selection.main.head;
    if (this.doc !== page.doc) {
      // Typing brings the line being written into the picture.
      if (room) this.want = Math.min(1, Math.max(0, (this.rowAt(page, caret) * step - box.h / 2) / room));
      this.doc = page.doc;
    }
    this.scroll += (this.want * room - this.scroll) * (1 - Math.exp(-dt * 8));
    const top = box.y - this.scroll;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, box.y - page.size * 0.3, W, box.h + page.size * 0.6);
    ctx.clip();
    ctx.font = `${page.size}px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';

    const sounding = this.link.sounding();
    const seen = new Map<string, number>();
    const pieces: { box: Box; color: string; pop: number; text: string }[] = [];
    const lines = new Map<number, string>();
    for (const hit of sounding) {
      const id = `${hit.id}@${hit.onset}`;
      const since = this.lit.get(id) ?? now;
      seen.set(id, since);
      const first = this.rowAt(page, hit.from);
      for (let i = first; i < page.rows.length && page.rows[i].from < hit.to; i++) {
        const row = page.rows[i];
        const from = Math.max(hit.from, row.from);
        const to = Math.min(hit.to, row.to);
        if (to <= from) continue;
        lines.set(i, lines.get(i) ?? hit.color);
        pieces.push({
          box: { x: box.x + (row.indent + from - row.from) * page.char, y: top + i * step, w: (to - from) * page.char, h: step },
          color: hit.color,
          pop: Math.exp((since - now) / 130),
          text: state.doc.sliceString(from, to),
        });
      }
    }
    this.lit = seen;

    // lines with something sounding get a wash and an edge in its colour
    for (const [i, color] of lines) {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(box.x - page.size * 0.4, top + i * step, box.w * 0.92, step);
      ctx.globalAlpha = 0.85;
      ctx.fillRect(box.x - page.size * 0.6, top + i * step, page.size * 0.2, step);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(page.text, box.x, top);

    for (const { box: b, color, pop, text } of pieces) {
      const grow = page.size * (0.08 + 0.14 * pop);
      ctx.beginPath();
      ctx.rect(b.x - grow, b.y + step * 0.1 - grow / 2, b.w + grow * 2, step * 0.8 + grow);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.34 + 0.4 * pop;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = page.size * 0.08;
      ctx.globalAlpha = 0.9;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fillText(text, b.x, b.y + step / 2);
    }

    if (this.view.hasFocus) {
      const i = this.rowAt(page, caret);
      const row = page.rows[i];
      ctx.fillStyle = '#fff';
      ctx.fillRect(box.x + (row.indent + Math.min(caret, row.to) - row.from) * page.char, top + i * step + step * 0.12, page.size * 0.12, step * 0.76);
    }
    ctx.restore();
  }

  private rowAt(page: Page, pos: number): number {
    let i = page.rows.length - 1;
    while (i > 0 && page.rows[i].from > pos) i--;
    return i;
  }

  /** The code as a picture, made again only when it changes. As large as fits, down to a size that stays readable. */
  private layOut(box: Box): Page {
    const { state } = this.view;
    const width = Math.round(box.w);
    if (this.page?.doc === state.doc && this.page.text.width === width) return this.page;
    const code = state.doc.toString();
    const { ctx } = this;
    const short = Math.min(this.canvas.width, this.canvas.height);
    let size = Math.round(short * LARGEST);
    let rows: CodeRow[] = [];
    let char = 0;
    for (; ; size--) {
      ctx.font = `${size}px ${CODE_FONT}`;
      char = ctx.measureText('0'.repeat(20)).width / 20;
      rows = wrapCode(code.trimEnd(), Math.max(10, Math.floor(box.w / char))).slice(0, MAX_ROWS);
      if (size <= short * SMALLEST || rows.length * size * LINE <= box.h) break;
    }

    const text = document.createElement('canvas');
    text.width = width;
    text.height = Math.ceil(rows.length * size * LINE);
    const c = text.getContext('2d')!;
    c.font = ctx.font;
    c.textBaseline = 'middle';
    const plain = getComputedStyle(this.view.contentDOM).color;
    const paint = (from: number, to: number, color: string) => {
      c.fillStyle = color;
      rows.forEach((row, i) => {
        const a = Math.max(from, row.from);
        const b = Math.min(to, row.to);
        if (b > a) c.fillText(code.slice(a, b), (row.indent + a - row.from) * char, (i + 0.5) * size * LINE);
      });
    };
    let at = 0;
    const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
    highlightTree(tree, { style: (tags) => highlightingFor(state, tags) }, (from, to, classes) => {
      if (from > at) paint(at, from, plain);
      paint(from, to, this.colorOf(classes, plain));
      at = to;
    });
    paint(at, code.length, plain);
    return (this.page = { doc: state.doc, rows, size, char, text });
  }

  /** The colour the editor's theme gives a kind of token. */
  private colorOf(classes: string, plain: string): string {
    let color = this.colors.get(classes);
    if (!color) {
      const probe = document.createElement('span');
      probe.className = classes;
      probe.style.display = 'none';
      this.view.dom.parentElement!.append(probe);
      this.colors.set(classes, (color = getComputedStyle(probe).color || plain));
      probe.remove();
    }
    return color;
  }
}
