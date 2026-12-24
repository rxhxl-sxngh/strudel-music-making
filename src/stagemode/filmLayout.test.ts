import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmLayout, filmSize, HORIZON, wrapCode } from './filmLayout.ts';

const windows = [
  { name: 'laptop', portrait: false, stage: { w: 1440, h: 810, inset: 461 }, code: true },
  { name: 'wide screen', portrait: false, stage: { w: 2560, h: 1080, inset: 560 }, code: true },
  { name: 'narrow window', portrait: false, stage: { w: 1000, h: 900, inset: 320 }, code: true },
  { name: 'no code', portrait: false, stage: { w: 1440, h: 900, inset: 0 }, code: false },
  { name: 'phone', portrait: true, stage: { w: 393, h: 528, inset: 0 }, code: true },
  { name: 'phone without code', portrait: true, stage: { w: 393, h: 852, inset: 0 }, code: false },
  { name: 'phone turned over while filming', portrait: true, stage: { w: 852, h: 393, inset: 300 }, code: true },
];

for (const { name, portrait, stage, code } of windows) {
  test(`${name}: the stage fills the picture and keeps its centre and proportions`, () => {
    const [W, H] = filmSize(portrait, 720);
    const layout = filmLayout(W, H, stage, code);
    const s = layout.stage;
    assert.ok(Math.abs(s.w / s.h - stage.w / stage.h) < 1e-9);
    assert.ok(s.x <= 1e-6 && s.x + s.w >= W - 1e-6, 'covers the width');
    const bottom = layout.code && portrait ? layout.code.y : H;
    assert.ok(s.y <= 1e-6 && s.y + s.h >= bottom - 1e-6, 'covers the height');
    const centre = s.x + ((stage.inset + (stage.w - stage.inset) / 2) / stage.w) * s.w;
    const free = layout.code && !portrait ? layout.code.x + layout.code.w : 0;
    assert.ok(Math.abs(centre - (free + W) / 2) < W * 0.03, 'centred beside the code');
    const horizon = s.y + s.h * HORIZON;
    assert.ok(horizon > 0 && horizon < bottom, 'the horizon is in the picture');
    assert.equal(!!layout.code, code);
  });
}

test('sizes are the ones phones and apps use', () => {
  assert.deepEqual(filmSize(false, 1080), [1920, 1080]);
  assert.deepEqual(filmSize(true, 720), [720, 1280]);
});

test('wrapping keeps every character once and in order', () => {
  const code = 'drums: s("bd sd, hh*8").gain(.7).room(.2)\n\n  .lpf(200)\n' + 'x'.repeat(50);
  const rows = wrapCode(code, 20);
  assert.equal(rows.map((r) => code.slice(r.from, r.to)).join(''), code.replaceAll('\n', ''));
  for (const r of rows) assert.ok(r.to - r.from + r.indent <= 20);
  assert.ok(rows.some((r) => code.slice(r.from, r.to).startsWith('.room')), 'breaks before a call');
});
