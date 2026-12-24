import test from 'node:test';
import assert from 'node:assert/strict';
import { CEILING, KNEE, safetyCurve } from './safetyCurve.ts';

const curve = safetyCurve();
const at = (x: number) => curve[Math.round(((x + 1) / 2) * (curve.length - 1))];

test('normal levels pass through unchanged', () => {
  for (const x of [-KNEE, -0.5, 0, 0.25, 0.75]) assert.ok(Math.abs(at(x) - x) < 1e-3, `at ${x}`);
});

test('nothing gets past the ceiling, and louder in is never quieter out', () => {
  for (let i = 0; i < curve.length; i++) {
    assert.ok(Math.abs(curve[i]) <= CEILING);
    if (i) assert.ok(curve[i] >= curve[i - 1]);
  }
});
