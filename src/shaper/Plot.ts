import type { Handle, Picture, Values } from './plots';

const SVG = 'http://www.w3.org/2000/svg';
const make = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string) => {
  const e = document.createElementNS(SVG, tag);
  e.setAttribute('class', cls);
  return e;
};

export interface PlotHost {
  begin(): void;
  change(values: Values): void;
  end(): void;
  cancel(): void;
}

/** Shows a picture and turns drags on its handles into changed settings. */
export class Plot {
  readonly root = make('svg', 'shp-plot');
  /** The picture as it is on screen while a handle is held. */
  dragging: string | null = null;
  width = 0;
  height = 0;
  private shapes = make('g', '');
  private marker = make('circle', 'shp-now');
  // Kept across redraws: a touch ends when the element it began on goes away.
  private knobs = new Map<string, SVGGElement>();
  private picture: Picture | null = null;
  private drop: (() => void) | null = null;

  constructor(
    label: string,
    private host: PlotHost,
    onResize: () => void,
  ) {
    this.root.setAttribute('role', 'img');
    this.root.setAttribute('aria-label', label);
    this.marker.setAttribute('r', '5');
    this.marker.style.display = 'none';
    this.root.append(this.shapes, this.marker);
    new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || (width === this.width && height === this.height)) return;
      this.width = width;
      this.height = height;
      onResize();
    }).observe(this.root);
  }

  draw(picture: Picture) {
    this.picture = picture;
    this.shapes.innerHTML = picture.shapes;
    const wanted = new Set(picture.handles.map((h) => h.id));
    for (const [id, knob] of this.knobs) {
      if (wanted.has(id) || id === this.dragging) continue;
      knob.remove();
      this.knobs.delete(id);
    }
    for (const h of picture.handles) {
      const knob = this.knobs.get(h.id) ?? this.addKnob(h);
      knob.setAttribute('transform', `translate(${h.x.toFixed(1)} ${h.y.toFixed(1)})`);
    }
  }

  /** Put the marker where a note is, `t` seconds after it started. */
  mark(t: number | null) {
    const at = t === null ? null : (this.picture?.now?.(t) ?? null);
    this.marker.style.display = at ? '' : 'none';
    if (at) this.marker.setAttribute('transform', `translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`);
  }

  /** Stop a drag that is going on, keeping what it did. */
  release() {
    this.drop?.();
  }

  private addKnob(h: Handle): SVGGElement {
    const knob = make('g', `shp-knob shp-${h.axis}`);
    knob.dataset.handle = h.id;
    const reach = make('circle', 'shp-reach');
    reach.setAttribute('r', matchMedia('(pointer: coarse)').matches ? '22' : '13');
    const dot = make('circle', 'shp-dot');
    dot.setAttribute('r', '6.5');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = h.title;
    knob.append(title, reach, dot);
    this.root.append(knob);
    this.knobs.set(h.id, knob);
    // The style touch-action isn't reliable on a part of a picture, and the page would scroll along with the finger.
    knob.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    knob.addEventListener('pointerdown', (e) => this.grab(e, h.id, knob));
    return knob;
  }

  private grab(e: PointerEvent, id: string, knob: SVGGElement) {
    if (e.button !== 0 || this.dragging) return;
    // What the handle means is fixed when it is grabbed; the drag only moves it.
    const handle = this.picture?.handles.find((h) => h.id === id);
    if (!handle) return;
    e.preventDefault();
    knob.setPointerCapture(e.pointerId);
    this.dragging = id;
    knob.classList.add('on');
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) this.host.begin();
      moved = true;
      this.host.change(handle.drag(handle.x + dx, handle.y + dy, dx, dy));
    };
    const stop = (cancelled: boolean) => {
      knob.removeEventListener('pointermove', move);
      knob.removeEventListener('pointerup', up);
      knob.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key, true);
      knob.classList.remove('on');
      this.dragging = null;
      this.drop = null;
      if (!moved) return;
      if (cancelled) this.host.cancel();
      else this.host.end();
    };
    const up = () => stop(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      stop(true);
    };
    this.drop = up;
    knob.addEventListener('pointermove', move);
    knob.addEventListener('pointerup', up);
    knob.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key, true);
  }
}
