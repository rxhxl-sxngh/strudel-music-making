import assert from 'node:assert/strict';
import { test } from 'node:test';
import { percentAt, readSize, step } from './size.ts';

const range = { min: 25, max: 70 };

test('a saved size is kept inside the range, and nonsense is ignored', () => {
  assert.equal(readSize('50.5', range), 50.5);
  assert.equal(readSize('3', range), 25);
  assert.equal(readSize('900', range), 70);
  for (const bad of [null, '', 'wide', 'NaN']) assert.equal(readSize(bad, range), null);
});

test('the pointer sets the size, measured from the side the area grows from', () => {
  assert.equal(percentAt(300, 0, 1000, range), 30);
  assert.equal(percentAt(-20, 0, 1000, range), 25);
  // Bottom to top: the panel below the line.
  assert.equal(percentAt(400, 700, 100, range), 50);
  assert.equal(percentAt(5, 5, 5, range), 25);
});

test('arrow keys move only the divider they point along', () => {
  assert.equal(step('ArrowRight', 'x', 50, range), 52);
  assert.equal(step('ArrowUp', 'x', 50, range), null);
  assert.equal(step('ArrowUp', 'y', 50, range), 52);
  assert.equal(step('ArrowDown', 'y', 26, range), 25);
  assert.equal(step('End', 'y', 26, range), 70);
});
