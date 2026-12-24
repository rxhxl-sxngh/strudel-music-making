import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GapFiller, type DrawnHap } from './drawGaps.ts';

/** Eight events per loop. */
const pattern = {
  queryArc: (begin: number, end: number): DrawnHap[] => {
    const out: DrawnHap[] = [];
    for (let i = Math.ceil(begin * 8); i / 8 < end; i++) out.push({ whole: { begin: i / 8 }, hasOnset: () => true });
    return out;
  },
};
const starts = (haps: DrawnHap[]) => haps.map((h) => Number(h.whole!.begin) * 8);

test('a long frame leaves no hole and no doubles', () => {
  const gaps = new GapFiller(2);
  const haps = pattern.queryArc(0, 2);
  gaps.fill(haps, 0, pattern);
  // The drawer moved on by half a loop but only looked up its last tenth.
  haps.push(...pattern.queryArc(2.4, 2.5));
  gaps.fill(haps, 0.5, pattern);
  assert.deepEqual(starts(haps), Array.from({ length: 20 }, (_, i) => i));
});

test('ordinary frames and jumps back look nothing up', () => {
  const gaps = new GapFiller(2);
  const never = { queryArc: () => assert.fail('looked up') };
  for (const time of [5, 5.02, 5.1, 0, 0.05]) gaps.fill([], time, never);
});
