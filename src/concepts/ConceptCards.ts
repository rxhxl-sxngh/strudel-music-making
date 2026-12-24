import { focusUnlessTouch } from '../touch';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { playEvents, type Preview } from '../audio/playEvents';
import type { Plan } from '../sounds/insert.ts';
import { cardById, cardFor, cards, type Card } from './cards.ts';
import { layerHelp, layerSpots, type OfferedTry } from './layerHelp.ts';
import { artPicture, eventPictures, toEvents, type PicHost } from './picture.ts';
import { findSpots, spotAt, type Spot } from './spots.ts';
import './concepts.css';

/**
 * Concept cards: rest the mouse on a Strudel function (or tap it on a phone)
 * to see what it does as code you already know, with a before/after picture.
 * F1 opens the card for whatever the cursor is on.
 *
 * Every named or `$:` layer also has a "?" after its label, with help for the
 * layer as a whole.
 */

const HOVER_DELAY = 450;
/** Symbols are tiny and sit where people edit rhythms, so they wait a little longer. */
const SYMBOL_DELAY = 750;
const LEAVE_DELAY = 280;
const TAP_SLOP = 10;
const LOOP_SECONDS = 2;

export interface ConceptHost extends PicHost {
  /** Runs a snippet and returns its pattern, without touching the song. */
  run(code: string): Promise<any>;
  /** Resolves once Strudel's functions are in scope. */
  ready: Promise<void>;
  isPlaying(): boolean;
  /** Sounds one event now-ish. `at` is on the clock that `audioTime` reads. */
  playHap(hap: any, at: number, cps: number): void;
  audioTime(): number;
  /** Changes the song, as one undoable step, and plays the change if the song is playing. */
  apply(plan: Plan): void;
  /** Starts the audio engine; resolves when it can play. Called from a click. */
  startAudio(): Promise<void>;
}

const spotsField = StateField.define<{ spots: Spot[]; marks: DecorationSet }>({
  create: (state) => scan(state.doc.toString()),
  update: (value, tr) => (tr.docChanged ? scan(tr.newDoc.toString()) : value),
  provide: (f) => EditorView.decorations.from(f, (v) => v.marks),
});

/** The "?" after a layer's label. The mark itself is drawn by CSS, so it never ends up in the code's text. */
class HelpMark extends WidgetType {
  private from: number;

  constructor(from: number) {
    super();
    this.from = from;
  }

  eq(other: HelpMark) {
    return other.from === this.from;
  }

  toDOM() {
    const mark = el('span', 'cc-spot cc-help');
    mark.dataset.cc = String(this.from);
    mark.setAttribute('role', 'button');
    mark.setAttribute('aria-label', 'Help with this layer, F1');
    return mark;
  }
}

function scan(code: string) {
  const layers = layerSpots(code);
  const functions = findSpots(code);
  const marks: Range<Decoration>[] = functions.map((s) =>
    Decoration.mark({ class: s.symbol ? 'cc-spot cc-symbol' : 'cc-spot', attributes: { 'data-cc': String(s.from) } }).range(s.from, s.to),
  );
  for (const s of layers) marks.push(Decoration.widget({ widget: new HelpMark(s.from), side: -1 }).range(s.layer!));
  return { spots: [...layers, ...functions], marks: Decoration.set(marks, true) };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class ConceptCards {
  private card = el('div', 'cc-card');
  /** What to give the focus back to. */
  private opener: HTMLElement | null = null;
  private spot: Spot | null = null;
  private pending: Spot | null = null;
  private showTimer: number | undefined;
  private hideTimer: number | undefined;
  private touch: { x: number; y: number; at: number } | null = null;
  private preview: Preview | null = null;
  /** Guards against a slow picture landing in a card that has since changed. */
  private generation = 0;

  constructor(private view: EditorView, private host: ConceptHost) {
    this.card.hidden = true;
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-label', 'Concept card');
    document.body.append(this.card);
    view.dispatch({ effects: StateEffect.appendConfig.of(spotsField) });

    this.card.addEventListener('mouseenter', () => clearTimeout(this.hideTimer));
    this.card.addEventListener('mouseleave', () => this.scheduleHide());
    this.bindMouse(view.dom);
    this.bindTouch(view.contentDOM);

    // Capture phase, so F1 and Esc work before the editor's own keys.
    document.addEventListener('keydown', (e) => this.onKey(e), true);
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !this.card.contains(e.target as Node) && !view.dom.contains(e.target as Node)) this.close();
    });
    // A floating card would drift away from its word; the phone sheet stays put.
    const scrolled = () => !this.card.classList.contains('sheet') && this.close();
    view.scrollDOM.addEventListener('scroll', scrolled);
    view.dom.parentElement?.addEventListener('scroll', scrolled);
    window.addEventListener('resize', scrolled);
  }

  get isOpen() {
    return !this.card.hidden;
  }

  private spotOf(target: EventTarget | null): Spot | null {
    const mark = (target as Element | null)?.closest?.('.cc-spot');
    if (!mark) return null;
    const from = Number(mark.getAttribute('data-cc'));
    return this.view.state.field(spotsField).spots.find((s) => s.from === from) ?? null;
  }

  // ---- opening and closing

  private bindMouse(dom: HTMLElement) {
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      // A held button is a selection or a number being dragged; stay out of the way.
      const spot = e.buttons ? null : this.spotOf(e.target);
      if (!spot) {
        this.cancelPending();
        if (this.isOpen) this.scheduleHide();
        return;
      }
      if (this.isOpen && this.spot?.from === spot.from) {
        clearTimeout(this.hideTimer);
        this.hideTimer = undefined;
        this.cancelPending();
        return;
      }
      if (this.pending?.from === spot.from) return;
      this.cancelPending();
      this.pending = spot;
      this.showTimer = window.setTimeout(() => {
        this.pending = null;
        this.open(spot);
      }, spot.symbol ? SYMBOL_DELAY : HOVER_DELAY);
    });
    dom.addEventListener('pointerleave', () => {
      this.cancelPending();
      if (this.isOpen && !this.card.classList.contains('sheet')) this.scheduleHide();
    });
    dom.addEventListener('pointerdown', (e) => {
      this.cancelPending();
      if (e.pointerType !== 'touch') this.close();
    });
    // The "?" is a button, so it doesn't make anyone wait, and it doesn't move the cursor.
    const help = (e: Event) => ((e.target as Element).closest?.('.cc-help') ? this.spotOf(e.target) : null);
    dom.addEventListener('mousedown', (e) => void (help(e) && e.preventDefault()));
    dom.addEventListener('click', (e) => {
      const spot = help(e);
      if (spot) this.open(spot);
    });
  }

  private bindTouch(dom: HTMLElement) {
    dom.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      this.touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
    }, { passive: true });
    dom.addEventListener('touchend', (e) => {
      const start = this.touch;
      this.touch = null;
      const t = e.changedTouches[0];
      if (!start || Math.hypot(t.clientX - start.x, t.clientY - start.y) > TAP_SLOP || e.timeStamp - start.at > 500) return;
      const spot = this.spotOf(e.target);
      const again = this.isOpen && spot?.from === this.spot?.from;
      // Tapping a symbol places the cursor as usual: strings are where the editing happens.
      if (!spot || spot.symbol || again) return this.close();
      // The first tap reads, without bringing up the keyboard. A second tap on the name edits.
      e.preventDefault();
      this.view.contentDOM.blur();
      this.open(spot, true);
    }, { passive: false });
  }

  private onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.isOpen) {
      this.close();
      e.stopPropagation();
      return;
    }
    if (!this.view.dom.contains(e.target as Node)) return;
    if (e.key === 'F1') {
      e.preventDefault();
      const spot = spotAt(this.view.state.field(spotsField).spots, this.view.state.selection.main.head);
      if (spot) this.open(spot);
      else this.openIndex();
      this.card.focus();
      return;
    }
    this.cancelPending();
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) this.close();
  }

  private cancelPending() {
    clearTimeout(this.showTimer);
    this.pending = null;
  }

  private scheduleHide() {
    if (this.hideTimer !== undefined || this.card.classList.contains('sheet')) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = undefined;
      if (!this.card.matches(':hover') && !this.card.contains(document.activeElement)) this.close();
    }, LEAVE_DELAY);
  }

  close() {
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    this.cancelPending();
    this.stopPreview();
    this.generation++;
    const inside = this.card.contains(document.activeElement);
    this.card.hidden = true;
    if (inside) {
      if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
      else focusUnlessTouch(this.view);
    }
    this.opener = null;
    this.spot = null;
  }

  /** The card of a function or symbol, by name, next to whatever on the page asked for it. */
  show(name: string, near: Element) {
    const card = cardFor(name);
    if (!card) return;
    const at = near.getBoundingClientRect();
    this.reveal(null, matchMedia('(pointer: coarse)').matches);
    this.fill(card, name);
    this.place(at);
    if (near instanceof HTMLElement && !this.card.contains(near)) this.opener = near;
    this.card.focus({ preventScroll: true });
  }

  private open(spot: Spot, sheet = false) {
    const card = cardById.get(spot.card);
    if (!card && spot.layer === undefined) return;
    this.reveal(spot, sheet);
    if (card) this.fill(card, spot.symbol ? undefined : this.view.state.sliceDoc(spot.from, spot.to));
    else this.fillLayer(spot);
    this.place();
    // Keep the tapped word in the strip of editor above the sheet.
    if (sheet) this.view.dispatch({ effects: EditorView.scrollIntoView(spot.from, { y: 'start', yMargin: 4 }) });
  }

  /** Every card, by group. */
  private openIndex() {
    this.reveal(null, false);
    this.fillIndex();
    this.place();
  }

  private reveal(spot: Spot | null, sheet: boolean) {
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    this.stopPreview();
    this.spot = spot;
    this.card.classList.toggle('sheet', sheet);
    this.card.hidden = false;
    this.card.tabIndex = -1;
  }

  /** Under the word if there is room, above it otherwise, and always on screen. */
  private place(anchor?: DOMRect) {
    if (this.card.classList.contains('sheet')) {
      this.card.removeAttribute('style');
      return;
    }
    const at = anchor ?? this.view.coordsAtPos(this.spot?.from ?? this.view.state.selection.main.head) ?? this.view.dom.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = this.card;
    const gap = 6;
    const left = Math.max(8, Math.min(at.left - 12, innerWidth - w - 8));
    const below = at.bottom + gap;
    const above = at.top - gap - h;
    let top = below;
    if (below + h > innerHeight - 8) top = above >= 8 ? above : Math.max(8, innerHeight - h - 8);
    // No room above or below: sit beside the word instead of covering it.
    const covers = top < at.bottom && top + h > at.top;
    const beside = at.left + 90;
    this.card.style.left = `${covers && beside + w < innerWidth - 8 ? beside : left}px`;
    this.card.style.top = `${top}px`;
  }

  // ---- contents

  private head(title: HTMLElement, sub: string) {
    this.card.setAttribute('aria-label', title.textContent ?? '');
    const head = el('div', 'cc-head');
    const words = el('div');
    words.append(title, el('div', 'cc-title', sub));
    const x = el('button', 'cc-close', '✕');
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => this.close());
    head.append(words, x);
    return head;
  }

  private fill(card: Card, name = card.names[0]) {
    const generation = ++this.generation;
    this.stopPreview();
    const symbol = !/^\w/.test(name);
    const heading = el('code', 'cc-name', symbol ? name : `${name}()`);
    if (['signal', 'silence'].includes(card.id)) heading.textContent = name;

    const analogy = el('div', 'cc-analogy');
    analogy.append(el('span', 'cc-label', 'As code'), el('code', '', card.analogy));

    const compare = el('div', 'cc-compare');
    const slots = (['before', 'after'] as const).map((side) => {
      const row = el('div', `cc-side ${side}`);
      const line = el('div', 'cc-line-head');
      line.append(el('span', 'cc-label', side === 'before' ? 'Before' : 'After'), el('code', '', card[side]));
      const pic = el('div', 'cc-pic-slot');
      row.append(line, pic);
      compare.append(row);
      return { line, pic };
    });

    const foot = el('footer', 'cc-foot');
    const from = this.spot;
    if (from?.layer !== undefined) {
      const back = el('button', 'cc-chip cc-back', `‹ ${this.view.state.sliceDoc(from.from, from.to - 1).trim()}`);
      back.addEventListener('click', () => {
        this.fillLayer(from);
        this.place();
        this.card.focus({ preventScroll: true });
      });
      foot.append(back);
    }
    for (const id of card.see ?? []) foot.append(this.chip(cardById.get(id)!));
    const index = el('button', 'cc-all', 'All cards');
    index.addEventListener('click', () => {
      this.fillIndex();
      this.place();
    });
    foot.append(index);

    this.card.replaceChildren(this.head(heading, card.title), analogy, el('p', 'cc-text', card.text), compare, foot);
    this.card.scrollTop = 0;
    if (card.art) card.art.forEach((art, i) => slots[i].pic.append(artPicture(art, i ? 'After' : 'Before')));
    void this.fillPictures(card, slots, generation);
  }

  private async fillPictures(card: Card, slots: { line: HTMLElement; pic: HTMLElement }[], generation: number) {
    try {
      await this.host.ready;
      const codes = card.play ?? [card.before, card.after];
      const cycles = card.cycles ?? 1;
      const patterns = await Promise.all(codes.map((c) => this.host.run(c)));
      if (generation !== this.generation) return;
      const haps: Hap[][] = patterns.map((p) => p.queryArc(0, cycles));
      if (!card.art) {
        const [a, b] = haps.map((h) => toEvents(h, card, this.host));
        eventPictures(card, a, b).forEach((pic, i) => slots[i].pic.append(pic));
      }
      slots.forEach((slot, i) => slot.line.append(this.playButton(haps[i], cycles, slot.pic)));
    } catch (e) {
      console.warn(`concept card ${card.id}`, e);
    }
  }

  /** What a layer is for, what is particular about it, and edits to try. */
  private fillLayer(spot: Spot) {
    this.generation++;
    this.stopPreview();
    const help = layerHelp(this.view.state.doc.toString(), spot.layer!);
    if (!help) return this.close();
    const body: HTMLElement[] = [this.head(el('strong', 'cc-name', help.title), ''), el('p', 'cc-text', help.about)];
    for (const note of help.notes) {
      const row = el('div', 'cc-note');
      row.append(el('code', '', note.at), el('p', '', note.say));
      body.push(row);
    }
    if (help.tries.length) body.push(el('div', 'cc-label', 'Try'), ...help.tries.map((t, i) => this.tryRow(t, i, spot)));
    if (help.used.length) {
      const used = el('div', 'cc-group');
      used.append(...help.used.map((u) => this.chip(u.card, u.name)));
      body.push(el('div', 'cc-label', 'Used in this layer'), used);
    }
    this.card.replaceChildren(...body);
    this.card.scrollTop = 0;
  }

  private tryRow(t: OfferedTry, index: number, spot: Spot) {
    const row = el('div', 'cc-try');
    const button = el('button', 'cc-do', t.done ? 'Change back' : 'Try it');
    button.addEventListener('click', () => {
      this.host.apply(t.plan);
      // The label is above the change, so it is still where it was.
      const now = this.view.state.field(spotsField).spots.find((s) => s.from === spot.from && s.layer !== undefined);
      if (!now) return this.close();
      this.card.hidden = false;
      this.spot = now;
      this.fillLayer(now);
      this.card.querySelectorAll<HTMLElement>('.cc-do')[index]?.focus({ preventScroll: true });
    });
    const change = el('code');
    if (t.from) change.append(el('del', '', t.from), ' → ');
    change.append(el('ins', '', t.to));
    row.append(el('span', '', t.say), button, change);
    row.classList.toggle('done', t.done);
    return row;
  }

  private fillIndex() {
    this.generation++;
    this.stopPreview();
    const body = el('div', 'cc-index');
    for (const group of new Set(cards.map((c) => c.group))) {
      const row = el('div', 'cc-group');
      row.append(...cards.filter((c) => c.group === group).map((c) => this.chip(c)));
      body.append(el('div', 'cc-label', group), row);
    }
    this.card.replaceChildren(this.head(el('strong', 'cc-name', 'Concept cards'), 'Every function and symbol, explained as code'), body);
    this.card.scrollTop = 0;
  }

  private chip(card: Card, name = card.names[0]) {
    const b = el('button', 'cc-chip', name);
    b.title = card.title;
    b.addEventListener('click', () => {
      this.fill(card, name);
      this.place();
      // The chip that had the focus is gone; keep it in the card for keyboard users.
      this.card.focus({ preventScroll: true });
    });
    return b;
  }

  // ---- listening

  private playButton(haps: Hap[], cycles: number, pic: HTMLElement) {
    const b = el('button', 'cc-play', '▶');
    b.setAttribute('aria-label', 'Listen');
    b.title = 'Listen';
    b.addEventListener('click', async () => {
      const mine = b.classList.contains('on');
      this.stopPreview();
      if (mine) return;
      if (this.host.isPlaying()) {
        b.title = 'Stop the song first to hear this on its own';
        const note = el('span', 'cc-busy', 'Stop the song first');
        b.replaceWith(note);
        setTimeout(() => note.replaceWith(b), 1600);
        return;
      }
      b.classList.add('on');
      b.textContent = '■';
      const done = () => {
        b.classList.remove('on');
        b.textContent = '▶';
      };
      // The very first click also loads the audio engine, which can take a moment.
      const waiting: Preview = { stop: done };
      this.preview = waiting;
      await this.host.startAudio();
      if (this.preview === waiting) this.preview = this.startPreview(haps, cycles, pic, done);
    });
    return b;
  }

  private startPreview(haps: Hap[], cycles: number, pic: HTMLElement, done: () => void): Preview {
    const head = pic.querySelector<SVGElement>('.cc-playhead');
    const preview: Preview = playEvents(this.host, haps, {
      cycles,
      cps: (cycles > 2 ? 1.5 : 1) / LOOP_SECONDS,
      // One loop is short; play it twice so the ear gets a second look.
      passes: cycles === 1 ? 2 : 1,
      onTick: (loops) => {
        if (head) {
          const x = Number(head.dataset.left) + (((Math.max(0, loops) % cycles) / cycles) * Number(head.dataset.width));
          head.setAttribute('transform', `translate(${x - Number(head.dataset.left)} 0)`);
          head.classList.toggle('on', loops >= 0);
        }
        return !this.host.isPlaying();
      },
      onStop: () => {
        head?.classList.remove('on');
        if (this.preview === preview) this.preview = null;
        done();
      },
    });
    return preview;
  }

  private stopPreview() {
    this.preview?.stop();
    this.preview = null;
  }
}
