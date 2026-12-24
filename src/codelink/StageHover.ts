import type { CodeLink } from './CodeLink';
import { isTouch } from '../touch';
import type { LinkHap } from './hapIds';

/*
 * Code-to-sound linking, stage side: painters register where they drew each
 * event, so the pointer can find the event under it. Hover shows which code
 * made it; click jumps the editor there and spotlights the notes from it.
 */

type HitTest = (x: number, y: number) => boolean;

export type HitShape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'arc'; cx: number; cy: number; r: number; thickness: number; a0: number; a1: number };

/** Shapes drawn this frame, in canvas pixels. Later entries are on top. */
export class HitList {
  private items: { hap: LinkHap; shape: HitShape; test: HitTest }[] = [];
  clear() {
    this.items = [];
  }
  rect(hap: LinkHap, x: number, y: number, w: number, h: number) {
    const shape: HitShape = { kind: 'rect', x, y, w, h };
    this.items.push({ hap, shape, test: (px, py) => px >= x && px <= x + w && py >= y && py <= y + h });
  }
  /** An arc band around (cx, cy), between angles a0..a1 (radians, canvas convention). */
  arc(hap: LinkHap, cx: number, cy: number, r: number, thickness: number, a0: number, a1: number) {
    this.items.push({
      hap,
      shape: { kind: 'arc', cx, cy, r, thickness, a0, a1 },
      test: (px, py) => {
        const d = Math.hypot(px - cx, py - cy);
        if (Math.abs(d - r) > thickness / 2) return false;
        const tau = Math.PI * 2;
        let a = Math.atan2(py - cy, px - cx);
        while (a < a0) a += tau;
        while (a > a0 + tau) a -= tau;
        return a <= a1;
      },
    });
  }
  /** Every shape drawn this frame, for painting on top of a view. */
  shapes(): readonly { hap: LinkHap; shape: HitShape }[] {
    return this.items;
  }
  remove(drop: (hap: LinkHap) => boolean) {
    this.items = this.items.filter((i) => !drop(i.hap));
  }
  at(x: number, y: number): LinkHap | null {
    for (let i = this.items.length - 1; i >= 0; i--) if (this.items[i].test(x, y)) return this.items[i].hap;
    return null;
  }
}

export interface StageHoverOptions {
  canvas: HTMLCanvasElement;
  /** Element the tooltip and spotlight banner are placed in (positioned). */
  container: HTMLElement;
  hits: HitList;
  link: CodeLink;
  /** Short name for an event, e.g. "bd" or "piano · E4". */
  labelOf: (hap: LinkHap) => string;
  colorOf: (hap: LinkHap) => string;
}

export class StageHover {
  private tip: HTMLDivElement;
  private banner: HTMLDivElement;
  private current: LinkHap | null = null;

  constructor(private opts: StageHoverOptions) {
    const { canvas, container } = opts;
    this.tip = el('div', 'cl-tip');
    this.banner = el('div', 'cl-banner');
    container.append(this.tip, this.banner);

    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerleave', () => this.leave());
    canvas.addEventListener('click', (e) => {
      const hap = this.hapAt(e);
      if (hap) opts.link.reveal(hap);
      else opts.link.clearFocus();
    });
  }

  /** Show or hide the "spotlighting notes from …" banner. */
  showFocus(label: string | null) {
    if (!label) {
      this.banner.classList.remove('show');
      return;
    }
    this.banner.replaceChildren(
      text('span', 'Showing notes from '),
      text('code', label.length > 40 ? label.slice(0, 39) + '…' : label),
      text('span', ` · ${isTouch ? 'tap' : 'click'} the stage${isTouch ? '' : ' or press Esc'} to clear`, 'cl-dim'),
    );
    this.banner.classList.add('show');
  }

  private hapAt(e: PointerEvent | MouseEvent): LinkHap | null {
    const r = this.opts.canvas.getBoundingClientRect();
    const sx = this.opts.canvas.width / Math.max(r.width, 1);
    const sy = this.opts.canvas.height / Math.max(r.height, 1);
    return this.opts.hits.at((e.clientX - r.left) * sx, (e.clientY - r.top) * sy);
  }

  private move(e: PointerEvent) {
    const hap = this.hapAt(e);
    if (hap !== this.current) {
      this.current = hap;
      this.opts.link.setHover(hap);
      this.opts.canvas.style.cursor = hap ? 'pointer' : '';
      if (hap) this.fillTip(hap);
    }
    if (!hap) {
      this.tip.classList.remove('show');
      return;
    }
    const box = this.opts.container.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    // keep the tip inside the stage
    const flipX = x > box.width - 240;
    const below = y < this.tip.offsetHeight + 16;
    this.tip.style.left = `${flipX ? x - 14 : x + 14}px`;
    this.tip.style.top = `${below ? y + 18 : y - 12}px`;
    this.tip.style.transform = `translate(${flipX ? '-100%' : '0'}, ${below ? '0' : '-100%'})`;
    this.tip.classList.add('show');
  }

  private leave() {
    this.current = null;
    this.opts.link.setHover(null);
    this.opts.canvas.style.cursor = '';
    this.tip.classList.remove('show');
  }

  private fillTip(hap: LinkHap) {
    const { tokens, line } = this.opts.link.describe(hap);
    const head = el('div', 'cl-tip-head');
    const dot = el('span', 'cl-dot');
    dot.style.background = this.opts.colorOf(hap);
    head.append(dot, text('span', this.opts.labelOf(hap)));
    const body = el('div', 'cl-tip-body');
    if (tokens.length) {
      body.append(text('span', 'made by '));
      tokens.forEach((t, i) => {
        if (i) body.append(text('span', ' + '));
        body.append(text('code', t.length > 24 ? t.slice(0, 23) + '…' : t));
      });
      if (line) body.append(text('span', ` on line ${line}`, 'cl-dim'));
    } else {
      body.append(text('span', 'made by code without a mini-notation string', 'cl-dim'));
    }
    const foot = text('div', tokens.length ? 'Click to jump to the code' : '', 'cl-tip-foot');
    this.tip.replaceChildren(head, body, foot);
  }
}

function el(tag: string, cls: string): HTMLDivElement {
  const e = document.createElement(tag) as HTMLDivElement;
  e.className = cls;
  return e;
}

function text(tag: string, content: string, cls = ''): HTMLElement {
  const e = document.createElement(tag);
  e.textContent = content;
  if (cls) e.className = cls;
  return e;
}
