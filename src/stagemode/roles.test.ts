import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drumKind, roleOf, type RoleEvent } from './roles.ts';

const ev = (midi: number | null, begin = 0, len = 0.25, sound = 'triangle'): RoleEvent => ({ midi, begin, end: begin + len, sound });

test('unpitched sounds are drums', () => {
  assert.equal(roleOf('layer 1', [ev(null, 0, 0.25, 'bd'), ev(null, 0.5, 0.25, 'sd')]), 'drums');
  // a name never turns drums into something they are not
  assert.equal(roleOf('bass drum', [ev(null, 0, 0.25, 'bd')]), 'drums');
});

test('long unpitched samples are texture', () => {
  assert.equal(roleOf('air', [ev(null, 0, 1, 'wind')]), 'texture');
  assert.equal(roleOf('beat', [ev(null, 0, 1, 'bd')]), 'drums');
});

test('low lines are bass, stacked notes are chords, the rest is melody', () => {
  assert.equal(roleOf('$', [ev(36), ev(39, 0.25)]), 'bass');
  assert.equal(roleOf('$', [ev(60), ev(63), ev(67)]), 'chords');
  assert.equal(roleOf('$', [ev(60), ev(63, 0.25), ev(67, 0.5)]), 'melody');
});

test('the name written in the code wins for pitched parts', () => {
  assert.equal(roleOf('lead', [ev(36), ev(39, 0.25)]), 'melody');
  assert.equal(roleOf('bass', [ev(60)]), 'bass');
  assert.equal(roleOf('chords', []), 'chords');
});

test('drum kinds', () => {
  assert.deepEqual(['bd', '808bd', 'RolandTR909_sd', 'cp', 'hh', '808hc', 'oh', 'tabla'].map(drumKind), [
    'kick', 'kick', 'snare', 'snare', 'hat', 'hat', 'hat', 'other',
  ]);
});
