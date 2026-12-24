import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cues, type CueLayer } from './cues.ts';

const FPS = 30;

/** Plays a layer through at one cycle per second and lists when it entered (+) and left (-). */
function changes(begins: number[], length: number, until: number, { from = 0, mutedAt = Infinity, gap = [0, 0] } = {}): string[] {
  const cues = new Cues();
  const out: string[] = [];
  let here = false;
  for (let i = Math.round(from * FPS); i <= until * FPS; i++) {
    const time = i / FPS;
    const blank = time >= gap[0] && time < gap[1];
    const notes = begins.map((begin) => ({ begin, end: begin + length })).filter((n) => !blank && n.end > time - 2 && n.begin < time + 2);
    const layers: CueLayer[] = notes.length ? [{ key: 'a', audible: time < mutedAt, notes }] : [];
    cues.update(layers, time, 100 + time);
    const now = cues.get('a')?.here ?? false;
    if (now !== here && cues.get('a')!.since !== null) out.push(`${now ? '+' : '-'}${time.toFixed(1)}`);
    here = now;
  }
  return out;
}

const every = (from: number, to: number, step = 1) => Array.from({ length: (to - from) / step }, (_, i) => from + i * step);

test('a layer enters on its first note and leaves once nothing more is coming', () => {
  assert.deepEqual(changes(every(4, 8, 0.25), 0.25, 14), ['+4.0', '-8.3']);
});

test('a bar of rest inside a tune is not a change', () => {
  assert.deepEqual(changes([0, 1, 2.5, 4, 5, 6.5, 8], 0.25, 8), ['+0.0']);
});

test('muting is noticed at once', () => {
  assert.deepEqual(changes(every(0, 20), 1, 8, { mutedAt: 5 }), ['+0.0', '-5.0']);
});

test('events missing for a moment after a re-run are not a change', () => {
  assert.deepEqual(changes(every(0, 20), 1, 8, { gap: [3, 3.15] }), ['+0.0']);
});

test('a song that is already going does not arrive all at once', () => {
  assert.deepEqual(changes(every(0, 20, 0.5), 0.1, 14, { from: 9.3 }), []);
});

test('a layer about to enter announces itself', () => {
  const cues = new Cues();
  const at = (time: number) => {
    cues.update([{ key: 'a', audible: true, notes: [{ begin: 4, end: 5 }] }], time, time);
    return cues.get('a')!.coming;
  };
  assert.equal(at(1), 0);
  assert.equal(at(3), 0.5);
  assert.ok(at(3.9) > 0.9);
  assert.equal(at(4), 0);
});
