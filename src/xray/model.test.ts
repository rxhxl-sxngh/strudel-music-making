import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, findMiniStrings, stringAt, timingCallsAfter, fraction } from './model.ts';

test('finds mini strings, skipping comments and single quotes', () => {
  const code = `// "not this"\n$: s("bd sd").bank('RolandTR909') /* "nor this" */\nnote(\`c e\`)`;
  const found = findMiniStrings(code).map((s) => s.content);
  assert.deepEqual(found, ['bd sd', 'c e']);
  const s = findMiniStrings(code)[0];
  assert.equal(stringAt(findMiniStrings(code), s.start + 3)?.content, 'bd sd');
  assert.equal(stringAt(findMiniStrings(code), s.start), null);
});

test('steps, groups, rests and repeats', () => {
  const x = analyze('bd [sd sd] ~ hh*2');
  assert.equal(x.error, undefined);
  assert.deepEqual(x.grid, [0, 0.25, 0.5, 0.75, 1]);
  const row0 = x.boxes.filter((b) => b.row === 0).map((b) => [b.kind, b.label]);
  assert.deepEqual(row0, [['step', 'bd'], ['group', '[sd sd]'], ['rest', 'rest'], ['repeat', 'hh*2']]);
  const row1 = x.boxes.filter((b) => b.row === 1).map((b) => [b.label, b.from, b.to]);
  assert.deepEqual(row1, [['sd', 0.25, 0.375], ['sd', 0.375, 0.5], ['hh', 0.75, 0.875], ['hh', 0.875, 1]]);
  assert.equal(x.rows, 2);
  assert.deepEqual(x.events.map((e) => e.label), ['bd', 'sd', 'sd', 'hh', 'hh']);
  assert.equal(x.period, 1);
  const sd = x.tokens.filter((t) => t.text === 'sd');
  assert.equal(sd.length, 2);
  assert.equal(sd[0].color, sd[1].color);
  assert.ok(x.notes.some((n) => n.text.includes('4 equal steps')));
});

test('alternation follows the loop', () => {
  const a = analyze('c <e g>', 0);
  const b = analyze('c <e g>', 1);
  assert.equal(a.period, 2);
  assert.ok(a.boxes.some((x) => x.row === 1 && x.label === 'e'));
  assert.ok(b.boxes.some((x) => x.row === 1 && x.label === 'g'));
});

test('layers, euclid, replicate and weight', () => {
  const x = analyze('bd*4, [- sd]*2');
  assert.equal(x.boxes.filter((b) => b.kind === 'repeat').length, 2);
  assert.ok(x.rows >= 3);
  const e = analyze('bd(3,8)');
  assert.equal(e.boxes.filter((b) => b.kind === 'slot').length, 8);
  assert.equal(e.boxes.filter((b) => b.kind === 'slot' && b.hit).length, 3);
  const r = analyze('bd!2 sd@2');
  assert.deepEqual(r.boxes.map((b) => [b.label, b.from, b.to]), [['bd', 0, 0.25], ['bd', 0.25, 0.5], ['sd', 0.5, 1]]);
});

test('parse errors are reported, not thrown', () => {
  assert.ok(analyze('bd [sd').error);
});

test('timing calls after the string', () => {
  const code = `$: s("bd sd").fast(2).gain(.5)\n\n$: note("c").slow(2)`;
  const s = findMiniStrings(code)[0];
  assert.deepEqual(timingCallsAfter(code, s), ['fast']);
  assert.equal(fraction(0.125), '1/8');
});

test('friendly parse errors and skipped coin flips', () => {
  assert.match(analyze('c [e g').error ?? '', /isn't closed/);
  const flips = Array.from({ length: 8 }, (_, c) => analyze('hh*8?', c));
  assert.ok(flips.some((x) => x.boxes.some((b) => b.skipped)));
});
