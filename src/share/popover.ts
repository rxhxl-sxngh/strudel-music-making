import './share.css';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A small panel that hangs under a toolbar button. */
export class Popover {
  readonly root = el('div', 'popover');

  constructor(
    private anchor: HTMLElement,
    label: string,
    /** Close on Escape or a click elsewhere. Off for panels that hold something you could lose. */
    light = true,
  ) {
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', label);
    this.root.hidden = true;
    document.body.append(this.root);
    addEventListener('resize', () => this.isOpen && this.place());
    if (!light) return;
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.isOpen && !this.root.contains(t) && !this.anchor.contains(t)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      this.close();
      this.anchor.focus();
    });
  }

  private more = document.getElementById('more');

  get isOpen() {
    return !this.root.hidden;
  }

  /** `anchor` is the button to hang under from now on, if it isn't the usual one. */
  open(anchor?: HTMLElement) {
    if (anchor) this.anchor = anchor;
    this.root.hidden = false;
    this.place();
  }

  close() {
    this.root.hidden = true;
  }

  private place() {
    // On phones the button can be inside the More menu; hang under the More button itself.
    const anchor = this.more?.offsetParent ? this.more : this.anchor;
    const a = anchor.getBoundingClientRect();
    const w = this.root.offsetWidth;
    this.root.style.left = `${Math.max(8, Math.min(a.right - w, innerWidth - w - 8))}px`;
    this.root.style.top = `${a.bottom + 6}px`;
  }
}
