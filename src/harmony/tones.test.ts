import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fullKey, guessKey, parseScale, stepOf, toneOf } from './tones.ts';

const tones = (scale: string, midis: number[]) => midis.map((m) => toneOf(m, parseScale(scale)!));

test('reads Strudel scale names', () => {
  const k = parseScale('D4:minor:pentatonic')!;
  assert.deepEqual([k.root, k.steps, k.name, k.guessed], [2, [0, 3, 5, 7, 10], 'D minor pentatonic', false]);
  assert.equal(parseScale(['C4', 'major'])!.name, 'C major');
  assert.equal(parseScale('nonsense'), null);
  assert.equal(parseScale(undefined), null);
});

test('major: the notes a semitone from the home chord are tense', () => {
  assert.deepEqual(tones('C:major', [60, 62, 64, 65, 67, 69, 71]), [
    'home', 'passing', 'settled', 'tense', 'settled', 'passing', 'tense',
  ]);
});

test('minor: steps 2 and 6 pull onto the home chord', () => {
  assert.deepEqual(tones('A:minor', [57, 59, 60, 62, 64, 65, 67]), [
    'home', 'tense', 'settled', 'passing', 'settled', 'tense', 'passing',
  ]);
});

test('pentatonic scales have no tense notes', () => {
  assert.ok(!tones('C:minor:pentatonic', [60, 63, 65, 67, 70]).includes('tense'));
  assert.ok(!tones('C:major:pentatonic', [60, 62, 64, 67, 69]).includes('tense'));
});

test('home is home in every octave, and outside notes are tense', () => {
  assert.deepEqual(tones('C:major', [24, 48, 84, 61]), ['home', 'home', 'home', 'tense']);
  assert.equal(stepOf(61, parseScale('C:major')!), null);
  assert.equal(stepOf(67, parseScale('C:major')!), 5);
});

test('chords over a pentatonic melody are judged against the full key', () => {
  const k = fullKey(parseScale('D4:minor:pentatonic')!);
  assert.deepEqual(k.steps, [0, 2, 3, 5, 7, 8, 10]);
});

test('guesses the key when no scale is written', () => {
  const line = (midis: number[]) => midis.map((midi, i) => ({ midi, begin: i / 4, end: (i + 1) / 4 }));
  assert.equal(guessKey(line([36, 39, 41, 43]))!.name, 'C minor');
  assert.equal(guessKey(line([60, 62, 64, 65, 67, 69, 71, 72]))!.name, 'C major');
  // the loop starts on C, so C is home even though the notes also fit E minor
  assert.equal(guessKey(line([60, 64, 67, 71]))!.name, 'C major');
  assert.equal(guessKey([]), null);
});
