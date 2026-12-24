import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findNumbers, formatLike, nudge, scrubValue } from './numbers.ts';
import { starters } from '../starters/starters.ts';
import { examples } from '../examples.ts';

const texts = (code: string) => findNumbers(code).map((n) => n.text);
const only = (code: string) => {
  const all = findNumbers(code);
  assert.equal(all.length, 1, `${code} -> ${all.map((n) => n.text)}`);
  return all[0];
};

test('finds numbers in code and in patterns, with exact ranges', () => {
  const code = 'setcpm(120/4)\n$: s("bd*4, [- sd]*2").gain(.9) // drums 99\n/* 5 */ $: n("0 -2 <4 7>").lpf(800)';
  const found = findNumbers(code);
  assert.deepEqual(found.map((n) => n.text), ['120', '4', '4', '2', '.9', '0', '-2', '4', '7', '800']);
  for (const n of found) assert.equal(code.slice(n.from, n.to), n.text);
});

test('leaves names alone', () => {
  assert.deepEqual(texts('s("808bd 808:3 hh27")'), ['3']);
  assert.deepEqual(texts('note("c2 eb3 f#4")'), []);
  assert.deepEqual(texts('chord("<Cm7 Ab^7 G7>*2")'), ['2']);
  assert.deepEqual(texts('n("0").scale("C4:minor").s("gm_epiano1")'), ['0']);
  assert.deepEqual(texts('let x1 = 1e3 + 0xff'), []);
  assert.deepEqual(texts("samples('github:a/b2'); samples(\"https://x.y/1/2\")"), []);
  assert.deepEqual(texts('n("0..3")'), []);
});

test('meaning comes from the surrounding call', () => {
  assert.equal(only('$: s("x").lpf(800)').spec.label, 'cut everything above');
  assert.equal(findNumbers('x.lpf(sine.range(500, 3000).slow(4))')[1].spec.log, true);
  assert.equal(findNumbers('x.lpf(sine.range(500, 3000).slow(4))')[2].spec.label, 'times slower');
  assert.equal(only('x.lpf("400")').spec.label, 'cut everything above');
  assert.equal(only('s("hh*8")').spec.label, 'repeats');
  assert.deepEqual(findNumbers('s("hh*<8 12>")').map((n) => n.spec.label), ['repeats', 'repeats']);
  assert.deepEqual(findNumbers('s("bd(3,8,2)")').map((n) => n.spec.label), ['hits', 'slots', 'rotation']);
  assert.equal(findNumbers('setcpm(120/4)')[1].spec.min, 1);
});

test('a drag can never write code that means something else', () => {
  // 5-3 must not become 5--1.
  const sub = findNumbers('x.add(5-3)')[1];
  assert.equal(sub.text, '3');
  assert.equal(scrubValue(sub.value, sub.spec, -1000), 0);
  // Dividing or stretching by zero breaks the clock.
  for (const code of ['x.slow(4)', 's("bd*4")', 'setcpm(120/4)', 'x.fast(1.5)', 's("bd/2")']) {
    for (const n of findNumbers(code)) assert.ok(scrubValue(n.value, n.spec, -99999) > 0, `${code} ${n.text}`);
  }
  assert.equal(scrubValue(0.3, only('x.delayfeedback(.3)').spec, 99999), 0.9);
});

test('values land on round numbers and keep the way they were written', () => {
  const gain = only('x.gain(.9)');
  assert.equal(formatLike(scrubValue(gain.value, gain.spec, -gain.spec.px), gain.text), '.85');
  assert.equal(formatLike(scrubValue(gain.value, gain.spec, gain.spec.px * 2), gain.text), '1');
  assert.equal(formatLike(-0.5, '-.2'), '-.5');
  // A value the drag itself produced keeps the same step next time.
  assert.equal(nudge(0.95, only('x.gain(.95)').spec, -1), 0.9);
  assert.equal(nudge(0.93, only('x.gain(.93)').spec, -1), 0.92);
  const lpf = only('x.lpf(800)');
  assert.equal(scrubValue(800, lpf.spec, 0), 800);
  assert.equal(scrubValue(800, lpf.spec, lpf.spec.px), 1600);
  assert.equal(scrubValue(800, lpf.spec, -lpf.spec.px), 400);
  assert.equal(scrubValue(800, lpf.spec, 1e6), 20000);
  assert.equal(nudge(4, only('s("hh*4")').spec, 1), 5);
  assert.equal(nudge(0.333, only('x.gain(.333)').spec, 1), 0.34);
});

test('every number in the shipped songs stays put until dragged a full step', () => {
  const songs = [...examples.map((e) => e.code), ...starters.flatMap((s) => s.layers.map((l) => l.code))];
  let count = 0;
  for (const code of songs) {
    for (const n of findNumbers(code)) {
      count++;
      assert.equal(code.slice(n.from, n.to), n.text);
      assert.equal(scrubValue(n.value, n.spec, 0), n.value);
      assert.notEqual(scrubValue(n.value, n.spec, 40) !== n.value || scrubValue(n.value, n.spec, -40) !== n.value, false, `${n.text} in ${code}`);
    }
  }
  assert.ok(count > 100);
});
