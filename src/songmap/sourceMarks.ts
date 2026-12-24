import { StateEffect, StateField, type ChangeDesc } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

const setMarks = StateEffect.define<[number, number][]>();

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setMarks)) set = Decoration.set(e.value.map(([from, to]) => Decoration.mark({ class: 'sm-src' }).range(from, to)), true);
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Points at code from outside the editor. Ranges are given as they were when
 * the code was last read, and follow the edits made since.
 */
export class SourceMarks {
  private changes: ChangeDesc | null = null;

  constructor(
    private view: EditorView,
    onEdit: () => void,
  ) {
    view.dispatch({
      effects: StateEffect.appendConfig.of([
        marksField,
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          this.changes = this.changes ? this.changes.composeDesc(u.changes.desc) : u.changes.desc;
          onEdit();
        }),
      ]),
    });
  }

  /** The code was just read: ranges from now on refer to it as it is. */
  sync() {
    this.changes = null;
  }

  /** Outline these ranges (none clears the outline). */
  show(ranges: [number, number][], reveal = false) {
    const now = this.now(ranges);
    const scroll = reveal && now.length ? [EditorView.scrollIntoView(now[0][0], { y: 'nearest', yMargin: 40 })] : [];
    this.view.dispatch({ effects: [setMarks.of(now), ...scroll] });
  }

  /** Select the first range and bring it into view. */
  select(ranges: [number, number][]): boolean {
    const [first] = this.now(ranges);
    if (!first) return false;
    this.view.dispatch({ selection: { anchor: first[0], head: first[1] }, effects: EditorView.scrollIntoView(first[0], { y: 'center' }) });
    return true;
  }

  private now(ranges: [number, number][]): [number, number][] {
    const end = this.view.state.doc.length;
    return ranges
      .map(([from, to]): [number, number] => {
        if (this.changes && to <= this.changes.length) return [this.changes.mapPos(from, 1), this.changes.mapPos(to, -1)];
        return [from, Math.min(to, end)];
      })
      .filter(([from, to]) => from < to && to <= end)
      .sort((a, b) => a[0] - b[0]);
  }
}
