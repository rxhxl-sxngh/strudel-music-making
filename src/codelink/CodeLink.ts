import { focusUnlessTouch } from '../touch';
import { StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { idsOf, type LinkHap } from './hapIds';

/*
 * Code-to-sound linking, editor side.
 *
 * Every Strudel event ("hap") carries the source offsets of the mini-notation
 * tokens that made it (hap.context.locations). At eval time the transpiler also
 * reports every token range it saw (meta.miniLocations). We keep those ranges in
 * a StateField so CodeMirror maps them through later edits, and key each one by
 * its eval-time "start:end" id, which is what the haps carry.
 *
 * Three things hang off that:
 * - playing: tokens light up in the colour of the sound they made, with a pop on each hit
 * - hover: a note hovered in the visuals outlines the code that made it
 * - focus: clicking a token in the code tells the visuals to spotlight its notes
 */

export type Emphasis = 'focus' | 'dim' | null;

export interface CodeLinkOptions {
  /** Colour of a hap, so the code glows in the same colour as its notes on the stage. */
  colorOf: (hap: LinkHap) => string;
  /** Called when the set of spotlighted tokens changes (empty when cleared). */
  onFocusChange?: (label: string | null) => void;
}

interface Lit {
  color: string;
  /** Onset of the newest active hap, so a new hit re-creates the mark and replays its pop animation. */
  onset: number;
}

interface View {
  lit: Map<string, Lit>;
  hover: Set<string>;
  focus: Set<string>;
}

const setLocations = StateEffect.define<[number, number][]>();
const setView = StateEffect.define<View>();

const emptyView: View = { lit: new Map(), hover: new Set(), focus: new Set() };

/** Token ranges from the last eval, carried through edits. Invisible on their own. */
const locationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    if (tr.docChanged) set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setLocations)) continue;
      const len = tr.newDoc.length;
      const marks = e.value
        .filter(([from, to]) => from < len && to > from)
        .map(([from, to]) => Decoration.mark({ id: `${from}:${to}` }).range(from, Math.min(to, len)));
      set = Decoration.set(marks, true);
    }
    return set;
  },
});

const viewField = StateField.define<View>({
  create: () => emptyView,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setView)) v = e.value;
    return v;
  },
});

const decorations = EditorView.decorations.compute([locationsField, viewField], (state) => {
  const { lit, hover, focus } = state.field(viewField);
  if (!lit.size && !hover.size && !focus.size) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const litLines = new Map<number, string>();
  const it = state.field(locationsField).iter();
  for (; it.value; it.next()) {
    const id = it.value.spec.id as string;
    const hit = lit.get(id);
    const classes: string[] = [];
    const style: string[] = [];
    if (hit) {
      classes.push('cl-hit');
      style.push(`--cl:${hit.color}`);
      const line = state.doc.lineAt(it.from).from;
      if (!litLines.has(line)) litLines.set(line, hit.color);
    }
    if (hover.has(id)) classes.push('cl-hover');
    if (focus.has(id)) classes.push('cl-focus');
    if (!classes.length) continue;
    out.push(
      Decoration.mark({
        class: classes.join(' '),
        attributes: { style: style.join(';'), 'data-cl': hit ? String(hit.onset) : '' },
      }).range(it.from, it.to),
    );
  }
  for (const [from, color] of litLines) {
    out.push(Decoration.line({ class: 'cl-line', attributes: { style: `--cl:${color}` } }).range(from));
  }
  return Decoration.set(out, true);
});

export class CodeLink {
  private view: EditorView;
  private opts: CodeLinkOptions;
  private state: View = emptyView;
  private litKey = '';
  private hoverHap: LinkHap | null = null;
  private focusedAt = 0;

  constructor(view: EditorView, options: CodeLinkOptions) {
    this.view = view;
    this.opts = options;
    const ext: Extension = [
      locationsField,
      viewField,
      decorations,
      EditorView.updateListener.of((u) => {
        // Typing ends the spotlight: the token you clicked is being rewritten.
        if (u.docChanged) {
          if (this.state.focus.size) this.setFocus(new Set());
          return;
        }
        const pointer = u.transactions.some((tr) => tr.isUserEvent('select.pointer'));
        if (pointer && u.selectionSet) this.focusAtCaret();
      }),
      EditorView.domEventHandlers({
        keydown: (e) => {
          if (e.key === 'Escape' && this.state.focus.size) this.setFocus(new Set());
        },
      }),
    ];
    view.dispatch({ effects: StateEffect.appendConfig.of(ext) });
  }

  /** After each eval: the token ranges the transpiler found. */
  setLocations(locations: [number, number][] | undefined) {
    this.view.dispatch({ effects: setLocations.of(locations ?? []) });
    this.litKey = '';
    if (this.state.focus.size) this.setFocus(new Set());
  }

  /** Every frame while playing: light up the tokens of the haps sounding right now. */
  highlight(haps: LinkHap[]) {
    const lit = new Map<string, Lit>();
    for (const hap of haps) {
      if (!hap.whole) continue;
      const onset = hap.whole.begin.valueOf();
      for (const id of idsOf(hap)) {
        const prev = lit.get(id);
        if (!prev || prev.onset < onset) lit.set(id, { color: this.opts.colorOf(hap), onset });
      }
    }
    let key = '';
    for (const [id, l] of lit) key += `${id}@${l.onset}=${l.color};`;
    if (key === this.litKey) return;
    this.litKey = key;
    this.update({ lit });
  }

  /** The code that is sounding right now: where it is in the document, its colour and the start of its newest event. */
  sounding(): { id: string; from: number; to: number; color: string; onset: number }[] {
    const out: { id: string; from: number; to: number; color: string; onset: number }[] = [];
    if (!this.state.lit.size) return out;
    const it = this.view.state.field(locationsField).iter();
    for (; it.value; it.next()) {
      const id = it.value.spec.id as string;
      const hit = this.state.lit.get(id);
      if (hit) out.push({ id, from: it.from, to: it.to, ...hit });
    }
    return out;
  }

  /** Stopped: nothing is sounding. */
  clearPlaying() {
    this.litKey = '';
    this.update({ lit: new Map() });
  }

  /** A note on the stage is being hovered (or null when the pointer leaves it). */
  setHover(hap: LinkHap | null) {
    if (hap === this.hoverHap) return;
    this.hoverHap = hap;
    this.update({ hover: new Set(hap ? idsOf(hap) : []) });
  }

  /** The current range in the document for each of a hap's tokens. */
  rangesOf(hap: LinkHap): { id: string; from: number; to: number }[] {
    const want = new Set(idsOf(hap));
    const out: { id: string; from: number; to: number }[] = [];
    const it = this.view.state.field(locationsField).iter();
    for (; it.value; it.next()) if (want.has(it.value.spec.id)) out.push({ id: it.value.spec.id, from: it.from, to: it.to });
    return out.sort((a, b) => a.from - b.from);
  }

  /** The eval-time id of the token now at exactly this range, if the last run had it. */
  idAt(from: number, to: number): string | undefined {
    const it = this.view.state.field(locationsField).iter(from);
    for (; it.value && it.from <= from; it.next()) if (it.from === from && it.to === to) return it.value.spec.id;
    return undefined;
  }

  /**
   * The code that made a hap, as text, e.g. `bd` or `c3` + `piano`. Modifier
   * arguments like the 4 in "bd*4" are left out: they shape the rhythm but
   * aren't what you'd call the source of the sound.
   */
  describe(hap: LinkHap): { tokens: string[]; line: number | null } {
    const doc = this.view.state.doc;
    const ranges = this.rangesOf(hap);
    const named = ranges.filter((r) => !/[*/!@:%?]/.test(doc.sliceString(Math.max(0, r.from - 1), r.from)));
    const shown = named.length ? named : ranges;
    return {
      tokens: shown.map((r) => doc.sliceString(r.from, r.to)),
      line: shown.length ? doc.lineAt(shown[0].from).number : null,
    };
  }

  /**
   * Jump to a hap's code: select its first token and spotlight the notes that
   * token made. The first token is usually the most specific one (the "c" in
   * note("c e").s("piano"), not the "piano" every note shares).
   */
  reveal(hap: LinkHap) {
    const ranges = this.rangesOf(hap);
    if (!ranges.length) return false;
    const { id, from, to } = ranges[0];
    this.view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    focusUnlessTouch(this.view);
    this.setFocus(new Set([id]));
    return true;
  }

  /** How a painter should draw a hap: spotlighted, dimmed, or as usual. */
  emphasis(hap: LinkHap): Emphasis {
    if (this.hoverHap === hap) return 'focus';
    if (!this.state.focus.size) return null;
    for (const id of idsOf(hap)) if (this.state.focus.has(id)) return 'focus';
    return 'dim';
  }

  /** Seconds since the spotlight last changed, for a short flash on the stage. */
  focusAge(): number {
    return (performance.now() - this.focusedAt) / 1000;
  }

  hasFocus(): boolean {
    return this.state.focus.size > 0;
  }

  clearFocus() {
    if (this.state.focus.size) this.setFocus(new Set());
  }

  private focusAtCaret() {
    const { head, empty } = this.view.state.selection.main;
    const ids = new Set<string>();
    if (empty) {
      const it = this.view.state.field(locationsField).iter();
      for (; it.value; it.next()) {
        if (it.from > head) break;
        if (head <= it.to) ids.add(it.value.spec.id);
      }
    }
    this.setFocus(ids);
  }

  private setFocus(ids: Set<string>) {
    const same = ids.size === this.state.focus.size && [...ids].every((id) => this.state.focus.has(id));
    if (same) return;
    this.focusedAt = performance.now();
    this.update({ focus: ids });
    if (!this.opts.onFocusChange) return;
    if (!ids.size) return this.opts.onFocusChange(null);
    const doc = this.view.state.doc;
    const it = this.view.state.field(locationsField).iter();
    const texts: string[] = [];
    for (; it.value; it.next()) if (ids.has(it.value.spec.id)) texts.push(doc.sliceString(it.from, it.to));
    this.opts.onFocusChange(texts.join(' + '));
  }

  private update(patch: Partial<View>) {
    this.state = { ...this.state, ...patch };
    this.view.dispatch({ effects: setView.of(this.state) });
  }
}
