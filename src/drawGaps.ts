/*
 * Strudel's drawer looks up events a little at a time as they scroll into
 * view, and never more than a tenth of a loop per frame. After a longer frame
 * (a slow phone, a heavy edit) the rest was never looked up, which left holes
 * in the picture. This looks up the whole stretch again.
 */

const COVERED = 0.1;

export interface DrawnHap {
  whole?: { begin: { valueOf(): number } };
  hasOnset(): boolean;
}

export class GapFiller {
  private last = Infinity;
  private ahead: number;

  /** `ahead`: how far past the playhead events are drawn, in loops. */
  constructor(ahead: number) {
    this.ahead = ahead;
  }

  /** Call every frame with the events about to be drawn at `time`; adds missing ones in place. */
  fill(haps: DrawnHap[], time: number, pattern: { queryArc(begin: number, end: number): DrawnHap[] }) {
    const since = this.last;
    this.last = time;
    if (time - since <= COVERED) return;
    // Everything up to the playhead is past helping, and would be drawn as if it had sounded.
    const from = Math.max(since + this.ahead, time);
    const kept = haps.filter((h) => h.whole && h.whole.begin.valueOf() < from);
    const found = pattern.queryArc(from, time + this.ahead).filter((h) => h.hasOnset());
    haps.splice(0, haps.length, ...kept, ...found);
  }
}
