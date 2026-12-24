import type { EditorView } from '@codemirror/view';

/*
 * What a phone needs that a laptop doesn't: a menu for the top-bar buttons
 * that don't fit, keys for the symbols patterns are made of, and a page that
 * shrinks to the space the on-screen keyboard leaves.
 */

/** The buttons behind "More". On wide screens CSS lays them out in the bar and hides the button. */
export class MoreMenu {
  constructor(
    private button: HTMLButtonElement,
    private menu: HTMLElement,
  ) {
    button.addEventListener('click', () => this.set(!this.isOpen));
    // Anything picked in the menu closes it. A select is picked on change, not on the click that opens it.
    menu.addEventListener('click', (e) => (e.target as Element).closest('button') && this.set(false));
    menu.addEventListener('change', () => this.set(false));
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.isOpen && !menu.contains(t) && !button.contains(t)) this.set(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      this.set(false);
      button.focus();
    });
  }

  private get isOpen() {
    return this.menu.classList.contains('open');
  }

  private set(open: boolean) {
    if (!open && this.menu.contains(document.activeElement)) this.button.focus();
    this.menu.classList.toggle('open', open);
    this.button.setAttribute('aria-expanded', String(open));
  }
}

/** Pairs go around the selection, or leave the cursor between them. */
const KEYS: [text: string, name: string][] = [
  ['~', 'rest'],
  ['*', 'times'],
  [',', 'comma, runs patterns side by side'],
  ['[]', 'square brackets, split one step'],
  ['<>', 'angle brackets, one item per bar'],
  ['()', 'parentheses'],
  ['""', 'quotes'],
  ['.', 'dot'],
  ['!', 'exclamation mark, repeat a step'],
];

/** A row of symbols above the keyboard, where phones bury them two layers deep. Shown while the editor has focus. */
export class SymbolKeys {
  constructor(root: HTMLElement, view: EditorView) {
    for (const [text, name] of KEYS) {
      const key = document.createElement('button');
      key.textContent = text;
      key.setAttribute('aria-label', name);
      // Keep the focus in the editor, or the keyboard closes.
      key.addEventListener('pointerdown', (e) => e.preventDefault());
      key.addEventListener('mousedown', (e) => e.preventDefault());
      key.addEventListener('click', () => insertSymbol(view, text));
      root.append(key);
    }
    const show = (on: boolean) => {
      root.hidden = !on;
      document.body.classList.toggle('typing', on);
    };
    view.contentDOM.addEventListener('focus', () => show(true));
    view.contentDOM.addEventListener('blur', () => show(false));
  }
}

function insertSymbol(view: EditorView, text: string) {
  const { from, to } = view.state.selection.main;
  const [open, close] = text.length === 2 ? text : [text, ''];
  view.dispatch({
    changes: [
      { from, insert: open },
      { from: to, insert: close },
    ],
    selection: from === to ? { anchor: from + 1 } : { anchor: from + 1, head: to + 1 },
    scrollIntoView: true,
    userEvent: 'input.type',
  });
}

/**
 * Phone keyboards cover the page instead of resizing it. Following the visual
 * viewport keeps Play on screen above the code and the symbol row below it.
 */
export function fitAboveKeyboard(view: EditorView) {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = () => {
    // Pinch-zooming changes these numbers too, and should just zoom.
    const covered = vv.scale === 1 && window.innerHeight - vv.height > 120;
    document.body.style.height = covered ? `${vv.height}px` : '';
    if (covered) window.scrollTo(0, 0);
    return covered;
  };
  vv.addEventListener('resize', () => {
    if (fit() && view.hasFocus) view.dispatch({ scrollIntoView: true });
  });
  vv.addEventListener('scroll', fit);
}
