import { focusUnlessTouch } from '../touch';
import { StateEffect, StateField, type ChangeDesc, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { review } from './check';
import { stillBroken, explainError } from './runtime';
import type { Known, Mistake } from './types';
import { inWords, plainWords } from './words';
import './mistakes.css';

/*
 * Mistakes in the editor: a wavy line under the place, and a note below it that
 * says what is wrong and offers to fix it.
 *
 * Notes only appear after the code was run, never while someone is typing.
 * Working on the marked place takes the note away again, and so does closing
 * it; one that was closed stays away for the rest of the visit.
 */

export type Run = { code: string; pattern: any } | { code: string; error: unknown };

export interface MistakesHost {
  known: Known;
  /** Calls back whenever a sound is added to Strudel's registry. */
  onSounds(fn: () => void): void;
  /** The code was changed by a fix the person asked for. */
  onFixed(wasStopped: boolean): void;
  /** Notes came or went. */
  onChange(): void;
}

interface Note {
  id: number;
  mistake: Mistake;
}

const setNotes = StateEffect.define<Note[]>();
const dropNotes = StateEffect.define<(note: Note) => boolean>();

/** Songs that load their own sounds need a moment before one can be called missing. */
const OWN_SOUNDS_MS = 4000;
const RECHECK_MS = 300;

/** Carries a note through an edit, or drops it if the edit was made at the marked place. */
function moved(note: Note, changes: ChangeDesc): Note | null {
  const { mistake } = note;
  const unread = mistake.kind === 'syntax' || mistake.kind === 'mini';
  // Those take several keystrokes to repair; they go once the code can be read again.
  if (!unread && mistake.spots.some((s) => changes.touchesRange(s.from, s.to))) return null;
  const spots = mistake.spots.map((s) => ({ from: changes.mapPos(s.from, 1), to: changes.mapPos(s.to, -1) })).filter((s) => s.to > s.from);
  if (!spots.length) return null;
  const fixes = mistake.fixes
    .filter((f) => !f.changes.some((c) => changes.touchesRange(c.from, c.to)))
    .map((f) => ({ ...f, changes: f.changes.map((c) => ({ ...c, from: changes.mapPos(c.from, 1), to: changes.mapPos(c.to, 1) })) }));
  return { id: note.id, mistake: { ...mistake, spots, fixes } };
}

const notesField = StateField.define<Note[]>({
  create: () => [],
  update(notes, tr) {
    if (tr.docChanged && notes.length) notes = notes.map((n) => moved(n, tr.changes)).filter((n) => !!n);
    for (const e of tr.effects) {
      if (e.is(setNotes)) notes = e.value;
      if (e.is(dropNotes)) notes = notes.filter((n) => !e.value(n));
    }
    return notes;
  },
});

class NoteWidget extends WidgetType {
  constructor(
    private note: Note,
    private owner: Mistakes,
  ) {
    super();
  }

  eq(other: NoteWidget) {
    const [a, b] = [this.note, other.note];
    return a.id === b.id && a.mistake.text === b.mistake.text && a.mistake.fixes.map((f) => f.label).join() === b.mistake.fixes.map((f) => f.label).join();
  }

  toDOM() {
    const { id, mistake } = this.note;
    // The editor measures the outer box, and margins would escape it and push the line numbers off.
    const box = document.createElement('div');
    box.className = 'mk-box';
    const root = document.createElement('div');
    box.append(root);
    root.className = `mk-note ${mistake.stops ? 'mk-stops' : 'mk-warns'}`;
    root.dataset.test = 'mistake';
    root.setAttribute('role', 'note');
    const text = document.createElement('p');
    text.id = `mistake-${id}`;
    text.append(...inWords(mistake.text));
    const button = (label: string, cls: string, test: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.dataset.test = test;
      // On its own, a label like "hh" doesn't say what it repairs.
      b.setAttribute('aria-describedby', text.id);
      // Pressing a button in here must not move the cursor or bring up a phone's keyboard.
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', run);
      return b;
    };
    const close = button('✕', 'mk-close', 'mistake-close', () => this.owner.dismiss(id));
    close.setAttribute('aria-label', 'Hide this note');
    root.append(close, text);
    if (mistake.fixes.length) {
      const row = document.createElement('div');
      row.className = 'mk-fixes';
      mistake.fixes.forEach((fix, i) => row.append(button(fix.label, 'mk-fix', 'mistake-fix', () => this.owner.fix(id, i))));
      root.append(row);
    }
    return box;
  }

  ignoreEvent() {
    return true;
  }
}

const identity = (m: Mistake, state: EditorState) => `${m.kind} ${m.spots.map((s) => state.sliceDoc(s.from, s.to)).join('|')} ${m.text}`;

export class Mistakes {
  private last: Run | null = null;
  private closed = new Set<string>();
  private count = 0;
  private timer: number | undefined;
  private ranAt = 0;
  /** Running code that makes no sound, and it isn't clear why. */
  private silent = false;
  /** A recorded sound the song uses couldn't be downloaded. */
  private lost = false;
  /** A message with no place in the code. */
  private placeless: Mistake | null = null;

  constructor(
    private view: EditorView,
    private host: MistakesHost,
  ) {
    const decorations = EditorView.decorations.compute([notesField], (state) => this.decorate(state));
    view.dispatch({
      effects: StateEffect.appendConfig.of([
        notesField,
        decorations,
        EditorView.updateListener.of((u) => {
          const [before, after] = [u.startState.field(notesField, false), u.state.field(notesField)];
          if (u.docChanged && after.some((n) => n.mistake.stops)) this.later(() => this.recheck(), RECHECK_MS);
          if (u.docChanged && (this.placeless || this.silent)) {
            this.placeless = null;
            this.silent = false;
          }
          // Not from inside an update: whoever listens may want to change the editor too.
          if (before !== after) queueMicrotask(() => this.host.onChange());
        }),
      ]),
    });
    host.onSounds(() => {
      if (this.last && 'pattern' in this.last) this.later(() => this.look(), RECHECK_MS);
    });
    // Strudel only mentions this in the console. Each browser words it its own way.
    document.addEventListener('strudel.log', (e) => {
      const { message } = (e as CustomEvent<{ message: string }>).detail;
      if (this.lost || !/^\[getSchedule\] error: .*(decod|fetch|load failed|network)/i.test(message)) return;
      this.lost = true;
      this.host.onChange();
    });
    this.fitWidth();
  }

  /** The code was run: say what is wrong with it, if anything. */
  check(run: Run) {
    this.last = run;
    this.ranAt = performance.now();
    this.lost = false;
    this.look();
    const first = this.notes[0];
    if (first?.mistake.stops) this.reveal();
  }

  /** Another song is in the editor now. */
  clear() {
    this.last = null;
    this.lost = false;
    clearTimeout(this.timer);
    this.show([]);
  }

  /** What the status line should say about a program that can't run, or null when that is being repaired. */
  get stopped(): string | null {
    const note = this.notes.find((n) => n.mistake.stops);
    // The first sentence says what is wrong; how to solve it is in the note.
    if (note) return `Line ${this.lineOf(note)}: ${plainWords(note.mistake.text.split(/(?<=[.?]) (?=[A-Z`])/)[0])}`;
    return this.placeless && plainWords(this.placeless.text);
  }

  /** The same for a program that runs. */
  get hint(): string | null {
    const lines = [...new Set(this.notes.filter((n) => !n.mistake.stops).map((n) => this.lineOf(n)))];
    if (lines.length) return `see the note at line ${lines[0]}${lines.length > 1 ? ` and ${lines.length - 1} more` : ''}`;
    if (this.lost) return "a recorded sound couldn't be downloaded, so it is silent. Check your connection";
    return this.silent ? 'but nothing in this code makes a sound yet' : null;
  }

  /** Bring the first note into view. */
  reveal() {
    const first = this.notes[0];
    if (!first) return;
    this.view.requestMeasure({
      read: () => null,
      write: () => this.view.dom.querySelector('.mk-note')?.scrollIntoView({ block: 'nearest' }),
    });
  }

  fix(id: number, index: number) {
    const note = this.notes.find((n) => n.id === id);
    const fix = note?.mistake.fixes[index];
    if (!fix) return;
    this.keepFocus();
    this.view.dispatch({
      changes: fix.changes,
      effects: dropNotes.of((n) => n.id === id),
      userEvent: 'input.fix',
    });
    this.host.onFixed(note.mistake.stops);
  }

  dismiss(id: number) {
    const note = this.notes.find((n) => n.id === id);
    if (!note) return;
    this.keepFocus();
    if (!note.mistake.stops) this.closed.add(identity(note.mistake, this.view.state));
    this.view.dispatch({ effects: dropNotes.of((n) => n.id === id) });
  }

  /** The note goes away with the button that was pressed in it. */
  private keepFocus() {
    if (document.activeElement?.closest('.mk-note')) focusUnlessTouch(this.view);
  }

  private get notes(): Note[] {
    return this.view.state.field(notesField);
  }

  private lineOf(note: Note) {
    return this.view.state.doc.lineAt(note.mistake.spots[0].from).number;
  }

  private later(run: () => void, ms: number) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(run, ms);
  }

  private look() {
    const run = this.last;
    // Edited since it ran: the places no longer match, and the person is busy.
    if (!run || run.code !== this.view.state.doc.toString()) return this.show([]);
    if ('error' in run) {
      const mistake = explainError(run.code, run.error, this.host.known);
      this.placeless = mistake.spots.length ? null : mistake;
      return this.show(mistake.spots.length ? [mistake] : []);
    }
    let { mistakes, silent } = review(run.code, run.pattern, this.host.known);
    const wait = this.ranAt + OWN_SOUNDS_MS - performance.now();
    if (wait > 0 && /\bsamples\s*\(/.test(run.code) && mistakes.some((m) => m.kind === 'sound' || m.kind === 'bank')) {
      mistakes = mistakes.filter((m) => m.kind !== 'sound' && m.kind !== 'bank');
      this.later(() => this.look(), wait);
    }
    this.placeless = null;
    this.show(mistakes, silent);
  }

  private show(mistakes: Mistake[], silent = false) {
    const { state } = this.view;
    this.silent = silent;
    const old = this.notes;
    const notes = mistakes
      .filter((m) => m.stops || !this.closed.has(identity(m, state)))
      // A note that is still true stays as it is instead of blinking on every run.
      .map((mistake) => ({ id: old.find((n) => identity(n.mistake, state) === identity(mistake, state))?.id ?? ++this.count, mistake }));
    if (notes.length || old.length) this.view.dispatch({ effects: setNotes.of(notes) });
    this.host.onChange();
  }

  /** A repaired bracket or quote takes its note away; a new mistake waits for the next run. */
  private recheck() {
    if (stillBroken(this.view.state.doc.toString(), this.host.known)) return;
    this.view.dispatch({ effects: dropNotes.of((n) => n.mistake.kind === 'syntax' || n.mistake.kind === 'mini') });
  }

  private decorate(state: EditorState): DecorationSet {
    const out: Range<Decoration>[] = [];
    for (const note of state.field(notesField)) {
      const { spots, stops } = note.mistake;
      for (const { from, to } of spots) out.push(Decoration.mark({ class: `mk-spot ${stops ? 'mk-stops' : 'mk-warns'}` }).range(from, to));
      out.push(Decoration.widget({ widget: new NoteWidget(note, this), block: true, side: 1 }).range(state.doc.lineAt(spots[0].to).to));
    }
    return Decoration.set(out, true);
  }

  /** Long lines of code make the editor wider than what you see; the notes stay as wide as that. */
  private fitWidth() {
    const pane = this.view.dom.closest<HTMLElement>('.editor-pane') ?? this.view.dom;
    new ResizeObserver(() => {
      const gutter = this.view.contentDOM.getBoundingClientRect().left - this.view.dom.getBoundingClientRect().left;
      this.view.dom.style.setProperty('--mk-width', `${Math.max(180, pane.clientWidth - Math.max(0, gutter) - 24)}px`);
    }).observe(pane);
  }
}
