import { percentAt, readSize, step, type Range } from './size';

/*
 * A line between two areas that can be dragged, or moved with the arrow keys.
 * It only sets a CSS variable with a percentage; the stylesheet decides what
 * that means, so the phone layout can ignore it.
 */

export interface SplitterOptions {
  /** The area that is being divided, which also gets the CSS variable. */
  area: HTMLElement;
  /** `x` moves sideways and sizes what is left of it, `y` moves up and down and sizes what is below it. */
  axis: 'x' | 'y';
  variable: string;
  storageKey: string;
  label: string;
  range: Range;
}

export class Splitter {
  readonly root = document.createElement('div');
  /** Null until the user moves the line: the stylesheet has the initial size. */
  private size: number | null;

  constructor(private opts: SplitterOptions) {
    const { root } = this;
    const { axis, range, label, storageKey } = opts;
    root.className = `splitter splitter-${axis}`;
    root.tabIndex = 0;
    root.title = 'Drag to resize, double-click to reset';
    root.setAttribute('role', 'separator');
    root.setAttribute('aria-label', label);
    root.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
    root.setAttribute('aria-valuemin', String(range.min));
    root.setAttribute('aria-valuemax', String(range.max));
    this.size = readSize(localStorage.getItem(storageKey), range);
    this.apply();
    // Something to say before the line is on the page; the real value follows on focus.
    root.setAttribute('aria-valuenow', String(Math.round(this.size ?? (range.min + range.max) / 2)));

    root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      root.setPointerCapture(e.pointerId);
      root.classList.add('dragging');
    });
    root.addEventListener('pointermove', (e) => {
      if (!root.hasPointerCapture(e.pointerId)) return;
      this.set(this.percent(e.clientX, e.clientY));
    });
    root.addEventListener('lostpointercapture', () => {
      root.classList.remove('dragging');
      this.save();
    });
    root.addEventListener('dblclick', () => {
      this.set(null);
      localStorage.removeItem(storageKey);
    });
    root.addEventListener('focus', () => this.tell());
    root.addEventListener('keydown', (e) => {
      const next = step(e.key, axis, this.shown(), range);
      if (next === null) return;
      e.preventDefault();
      this.set(next);
      this.save();
    });
  }

  private percent(x: number, y: number) {
    const { area, axis, range } = this.opts;
    const box = area.getBoundingClientRect();
    return axis === 'x' ? percentAt(x, box.left, box.right, range) : percentAt(y, box.bottom, box.top, range);
  }

  /** Where the line is on screen, which can differ from what was asked for when space is short. */
  private shown() {
    const { left, right, top, bottom } = this.root.getBoundingClientRect();
    return this.percent((left + right) / 2, (top + bottom) / 2);
  }

  private set(size: number | null) {
    this.size = size;
    this.apply();
  }

  private save() {
    if (this.size !== null) localStorage.setItem(this.opts.storageKey, this.size.toFixed(1));
  }

  private apply() {
    const { area, variable } = this.opts;
    if (this.size === null) area.style.removeProperty(variable);
    else area.style.setProperty(variable, `${this.size}%`);
    if (document.activeElement === this.root) this.tell();
  }

  private tell() {
    this.root.setAttribute('aria-valuenow', String(Math.round(this.shown())));
  }
}
