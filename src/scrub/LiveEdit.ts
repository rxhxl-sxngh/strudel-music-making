import { Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { between } from './between';

/*
 * An edit that is heard while it is being made: a number dragged in the code,
 * a handle dragged in a picture of the sound. The changes on the way bypass
 * the undo history and the code re-evaluates as fast as it comfortably can;
 * the whole gesture becomes one undo step at the end.
 */

export interface LiveEditHost {
  isPlaying(): boolean;
  /** Re-evaluate during the edit. */
  preview(): Promise<unknown>;
  /** The value is final: save it, and evaluate if playing. */
  commit(): void;
}

export class LiveEdit {
  /** The code as it was when the edit began. */
  base = '';
  private open = false;
  private turn = 0;
  private settling = false;
  private pumping: Promise<void> | null = null;
  private stale = false;

  constructor(
    private view: EditorView,
    private host: LiveEditHost,
  ) {}

  /** True while values are still changing, so other features can wait for the final one. */
  get active(): boolean {
    return this.open || this.settling;
  }

  /** Returns the edit's number, for whoever may still want to finish it after another one began. */
  begin(): number {
    // One that is still waiting for more changes ends here, with its own undo step.
    if (this.open) void this.finish();
    this.base = this.view.state.doc.toString();
    this.open = true;
    return ++this.turn;
  }

  /** Put this version of the code in the editor, and play it. */
  show(code: string) {
    if (!this.open || !this.replace(code, 'scrub', false)) return;
    this.pump();
  }

  /** Keep what is in the editor now. */
  async finish(turn = this.turn) {
    if (!this.open || turn !== this.turn) return;
    this.open = false;
    const final = this.view.state.doc.toString();
    // Rewind outside the history, then redo the net change inside it: one gesture, one undo.
    if (this.replace(this.base, undefined, false)) this.replace(final, 'scrub', true);
    // Commit once the last in-flight preview is done, so it can't land after the final version.
    this.settling = true;
    await this.pumping;
    this.settling = false;
    if (!this.open) this.host.commit();
  }

  private replace(code: string, userEvent: string | undefined, undoable: boolean): boolean {
    const changes = between(this.view.state.doc.toString(), code);
    if (!changes) return false;
    this.view.dispatch({ changes, userEvent, annotations: undoable ? [] : Transaction.addToHistory.of(false) });
    return true;
  }

  /** Evaluate the newest version, at most one at a time, spaced by how long evaluating takes. */
  private pump() {
    if (!this.host.isPlaying()) return;
    this.stale = true;
    this.pumping ??= (async () => {
      while (this.stale && this.open) {
        this.stale = false;
        const t0 = performance.now();
        try {
          await this.host.preview();
        } catch (e) {
          console.warn('live edit', e);
        }
        const cost = performance.now() - t0;
        await new Promise((r) => setTimeout(r, Math.max(30, 90 - cost, cost)));
      }
      this.stale = false;
      this.pumping = null;
    })();
  }
}
