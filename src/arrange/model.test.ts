import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleFromName, writeMasks } from './model.ts';

const CODE = 'drums: s("bd*4")\n  .gain(.7)\n// the low end\nbass: note("c2")\n';
const bars = (...runs: [number, boolean][]) => runs.flatMap(([n, on]) => Array<boolean>(n).fill(on));

test('writing an arrangement twice replaces the first masks', () => {
  const first = writeMasks(CODE, [bars([8, false], [16, true]), bars([24, true])])!;
  assert.equal(first, CODE.replace('.gain(.7)', '.gain(.7)\n  .mask("<0!8 1!16>")'));
  const second = writeMasks(first, [bars([1, true], [23, false]), bars([8, false], [16, true])])!;
  assert.equal(second, CODE.replace('.gain(.7)', '.gain(.7)\n  .mask("<1 0!23>")').replace('note("c2")', 'note("c2")\n  .mask("<0!8 1!16>")'));
  assert.equal(writeMasks(second, [bars([24, true]), bars([24, true])]), CODE);
});

test('masks are only written when rows and blocks line up', () => assert.equal(writeMasks(CODE, [[true]]), null));

test('names give away the role', () => {
  assert.equal(roleFromName('hats'), 'perc');
  assert.equal(roleFromName('jam2'), 'lead');
  assert.equal(roleFromName('thing'), null);
});
