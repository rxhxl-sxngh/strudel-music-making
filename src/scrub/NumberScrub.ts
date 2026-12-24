import './scrub.css';
import { Prec, StateEffect, StateField, Transaction, type Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view';
import { layerAt, parseLayers } from '../layers/parseLayers';
import { findNumbers, formatLike, nudge, scrubValue, type ScrubNumber } from './numbers';

/*
 * Number scrubbing: drag a number in the code left or right and hear it change.
 *
 * The press itself is left to CodeMirror, so clicking a number still places the
 * cursor and dragging down still selects text. Only when the pointer clearly
 * moves sideways do we take over. While dragging, edits bypass the undo history
 * and the code re-evaluates as fast as it comfortably can; on release the whole
 * drag becomes one undo step.
 */

export interface ScrubHost {
  isPlaying(): boolean;
  /** Re-evaluate during a drag. */
  preview(): Promise<unknown>;
  /** The value is final: save it, and evaluate if playing. */
  commit(): void;
  /** Key of the layer whose number is being dragged, or null when done. */
  onLayer?(key: string | null): void;
}

interface Active {
  from: number;
  /** Line numbers of the layer the number is in. */
  lines: [number, number] | null;
}

interface Drag {
  num: ScrubNumber;
  /** Text currently in the document at num.from. */
  text: string;
  pixels: number;
  lastX: number;
  startX: number;
  startY: number;
  started: boolean;
}

const THRESHOLD = 4;
const setActive = StateEffect.define<Active | null>();

const activeField = StateField.define<Active | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setActive)) return e.value;
    return value;
  },
});

const numbersField = StateField.define<ScrubNumber[]>({
  create: (state) => findNumbers(state.doc.toString()),
  update: (value, tr) => (tr.docChanged ? findNumbers(tr.newDoc.toString()) : value),
});

const decorations = EditorView.decorations.compute([numbersField, activeField], (state): DecorationSet => {
  const active = state.field(activeField);
  const out: Range<Decoration>[] = state
    .field(numbersField)
    .map((n) => Decoration.mark({ class: n.from === active?.from ? 'scrub-num scrub-on' : 'scrub-num' }).range(n.from, n.to));
  if (active?.lines) {
    for (let l = active.lines[0]; l <= Math.min(active.lines[1], state.doc.lines); l++) {
      out.push(Decoration.line({ class: 'scrub-layer' }).range(state.doc.line(l).from));
    }
  }
  return Decoration.set(out, true);
});

export class NumberScrub {
  private drag: Drag | null = null;
  private bubble = document.createElement('div');
  private bubbleTimer: number | undefined;
  private commitTimer: number | undefined;
  private pumping: Promise<void> | null = null;
  private stale = false;
  private settling = false;

  constructor(
    private view: EditorView,
    private host: ScrubHost,
  ) {
    this.bubble.className = 'scrub-bubble';
    this.bubble.setAttribute('role', 'status');
    this.bubble.hidden = true;
    document.body.append(this.bubble);

    view.dispatch({
      effects: StateEffect.appendConfig.of([
        numbersField,
        activeField,
        decorations,
        Prec.high(
          keymap.of([
            { key: 'Alt-=', run: () => this.step(1), preventDefault: true },
            { key: 'Alt--', run: () => this.step(-1), preventDefault: true },
          ]),
        ),
      ]),
    });

    const content = view.contentDOM;
    content.addEventListener('pointerdown', (e) => {
      // Touch goes through touch events below, which can hold back scrolling.
      if (e.pointerType === 'touch' || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      this.arm(e.target, e.clientX, e.clientY);
    });
    // Capture on window runs before CodeMirror's own document listeners, so a
    // drag that has become a scrub doesn't also select text.
    window.addEventListener(
      'mousemove',
      (e) => {
        if (!this.drag) return;
        if (e.buttons === 0) return this.release();
        if (this.move(e.clientX, e.clientY, e)) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true,
    );
    window.addEventListener('mouseup', () => this.release(), true);
    window.addEventListener('blur', () => this.release());
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !this.drag?.started) return;
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      },
      true,
    );
    this.bindTouch(content);
  }

  /** True while values are still changing, so other features can wait for the final one. */
  get active(): boolean {
    return !!this.drag?.started || this.settling;
  }

  private bindTouch(content: HTMLElement) {
    // iOS only honours preventDefault on moves if a blocking listener existed at touch start.
    content.addEventListener('touchmove', () => {}, { passive: false });
    content.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return this.release();
        const t = e.touches[0];
        const target = e.target;
        if (!target || !this.arm(target, t.clientX, t.clientY)) return;
        // Listen on the touched node itself: edits replace it, but its touch events keep coming.
        const onMove = (ev: Event) => {
          const { clientX, clientY } = (ev as TouchEvent).touches[0];
          const d = this.drag;
          if (!d) return;
          const sideways = Math.abs(clientX - d.startX) >= Math.abs(clientY - d.startY);
          if (this.move(clientX, clientY) || (this.drag && sideways)) ev.preventDefault();
        };
        const onEnd = (ev: Event) => {
          target.removeEventListener('touchmove', onMove);
          target.removeEventListener('touchend', onEnd);
          target.removeEventListener('touchcancel', onEnd);
          // Don't let a finished drag also count as a tap that opens the keyboard.
          if (this.drag?.started && ev.cancelable) ev.preventDefault();
          this.release();
        };
        target.addEventListener('touchmove', onMove, { passive: false });
        target.addEventListener('touchend', onEnd);
        target.addEventListener('touchcancel', onEnd);
      },
      { passive: true },
    );
  }

  private numberAt(pos: number): ScrubNumber | undefined {
    return this.view.state.field(numbersField).find((n) => n.from <= pos && pos <= n.to);
  }

  private arm(target: EventTarget | null, x: number, y: number): boolean {
    this.release();
    const node = target instanceof Element ? target : ((target as Node | null)?.parentElement ?? null);
    const el = node?.closest('.scrub-num');
    if (!el || !this.view.contentDOM.contains(el)) return false;
    const num = this.numberAt(this.view.posAtDOM(el));
    if (!num) return false;
    // Pressing on a selection means moving that text.
    const { main } = this.view.state.selection;
    if (!main.empty && main.from < num.to && main.to > num.from) return false;
    this.drag = { num, text: num.text, pixels: 0, lastX: x, startX: x, startY: y, started: false };
    return true;
  }

  /** Returns true once the gesture is a scrub. */
  private move(x: number, y: number, keys: { shiftKey?: boolean; altKey?: boolean } = {}): boolean {
    const d = this.drag!;
    if (!d.started) {
      const dx = Math.abs(x - d.startX);
      const dy = Math.abs(y - d.startY);
      if (Math.max(dx, dy) < THRESHOLD) return false;
      if (dy > dx) {
        // Heading up or down: this is a text selection (or a scroll) after all.
        this.drag = null;
        return false;
      }
      d.started = true;
      d.lastX = x;
      this.begin(d);
    }
    d.pixels += (x - d.lastX) * (keys.shiftKey ? 5 : keys.altKey ? 0.2 : 1);
    d.lastX = x;
    const value = scrubValue(d.num.value, d.num.spec, d.pixels);
    this.write(d, value === d.num.value ? d.num.text : formatLike(value, d.num.text));
    return true;
  }

  private begin(d: Drag) {
    clearTimeout(this.commitTimer);
    document.documentElement.classList.add('scrubbing');
    this.view.dispatch({
      selection: { anchor: d.num.from },
      effects: setActive.of(this.activeAt(d.num.from)),
    });
    this.showBubble(d.num, d.text);
  }

  private activeAt(pos: number): Active {
    const { layers } = parseLayers(this.view.state.doc.toString());
    const layer = layers[layerAt(layers, pos)];
    this.host.onLayer?.(layer?.key ?? null);
    const doc = this.view.state.doc;
    if (!layer) return { from: pos, lines: null };
    const first = doc.lineAt(layer.start).number;
    let last = doc.lineAt(layer.end).number;
    // Blank lines and comments after a layer are about the next one.
    while (last > first && /^\s*(\/\/.*)?$/.test(doc.line(last).text)) last--;
    return { from: pos, lines: [first, last] };
  }

  private write(d: Drag, text: string) {
    if (text === d.text) return;
    this.view.dispatch({
      changes: { from: d.num.from, to: d.num.from + d.text.length, insert: text },
      annotations: Transaction.addToHistory.of(false),
      userEvent: 'scrub',
    });
    d.text = text;
    this.showBubble(d.num, text);
    this.pump();
  }

  private cancel() {
    const d = this.drag;
    if (!d) return;
    this.write(d, d.num.text);
    this.release();
  }

  private release() {
    const d = this.drag;
    this.drag = null;
    if (!d?.started) return;
    document.documentElement.classList.remove('scrubbing');
    this.bubble.hidden = true;
    this.host.onLayer?.(null);
    const { from } = d.num;
    if (d.text !== d.num.text) {
      // Rewind outside the history, then redo the net change inside it: one drag, one undo.
      this.view.dispatch({
        changes: { from, to: from + d.text.length, insert: d.num.text },
        annotations: Transaction.addToHistory.of(false),
      });
      this.view.dispatch({
        changes: { from, to: from + d.num.text.length, insert: d.text },
        userEvent: 'scrub',
      });
    }
    this.view.dispatch({ effects: setActive.of(null) });
    this.settle();
  }

  /** Commit once the last in-flight preview is done, so it can't land after the final version. */
  private async settle() {
    this.settling = true;
    await this.pumping;
    this.settling = false;
    if (!this.drag?.started) this.host.commit();
  }

  /** Evaluate the newest value, at most one at a time, spaced by how long evaluating takes. */
  private pump() {
    if (!this.host.isPlaying()) return;
    this.stale = true;
    this.pumping ??= (async () => {
      while (this.stale && this.drag?.started) {
        this.stale = false;
        const t0 = performance.now();
        try {
          await this.host.preview();
        } catch (e) {
          console.warn('number scrub', e);
        }
        const cost = performance.now() - t0;
        await new Promise((r) => setTimeout(r, Math.max(30, 90 - cost, cost)));
      }
      this.stale = false;
      this.pumping = null;
    })();
  }

  /** Alt+= and Alt+-: step the number at the cursor. */
  private step(direction: 1 | -1): boolean {
    const num = this.numberAt(this.view.state.selection.main.head);
    if (!num) return false;
    const text = formatLike(nudge(num.value, num.spec, direction), num.text);
    if (text !== num.text) {
      this.view.dispatch({ changes: { from: num.from, to: num.to, insert: text }, selection: { anchor: num.from }, userEvent: 'scrub' });
      clearTimeout(this.commitTimer);
      this.commitTimer = window.setTimeout(() => this.host.commit(), 200);
    }
    this.showBubble(num, text);
    this.bubbleTimer = window.setTimeout(() => (this.bubble.hidden = true), 1200);
    return true;
  }

  private showBubble(num: ScrubNumber, text: string) {
    clearTimeout(this.bubbleTimer);
    const { spec, fn } = num;
    const value = Number(text);
    const at = (v: number) => (spec.log ? Math.log2(Math.max(v, 20)) : v);
    const lo = at(spec.min);
    const span = at(spec.max) - lo;
    const share = span > 0 ? Math.min(1, Math.max(0, (at(value) - lo) / span)) : 0;

    const head = document.createElement('div');
    head.className = 'scrub-bubble-head';
    const name = document.createElement('span');
    name.textContent = spec.label || fn || 'number';
    const val = document.createElement('strong');
    val.textContent = spec.unit ? `${text} ${spec.unit}` : text;
    head.append(name, val);
    const bar = document.createElement('div');
    bar.className = 'scrub-bar';
    bar.style.setProperty('--at', String(share));
    this.bubble.replaceChildren(head, bar);
    if (spec.less || spec.more) {
      const ends = document.createElement('div');
      ends.className = 'scrub-ends';
      const less = document.createElement('span');
      less.textContent = `◂ ${spec.less ?? ''}`;
      const more = document.createElement('span');
      more.textContent = `${spec.more ?? ''} ▸`;
      ends.append(less, more);
      this.bubble.append(ends);
    }
    if (!this.host.isPlaying()) {
      const hint = document.createElement('div');
      hint.className = 'scrub-hint';
      hint.textContent = 'Press Play first to hear it change';
      this.bubble.append(hint);
    }
    this.bubble.hidden = false;

    const c = this.view.coordsAtPos(num.from);
    if (!c) return;
    const { width, height } = this.bubble.getBoundingClientRect();
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, c.left - 20));
    const top = c.top - height - 10 > 0 ? c.top - height - 10 : c.bottom + 10;
    this.bubble.style.left = `${left}px`;
    this.bubble.style.top = `${top}px`;
  }
}
