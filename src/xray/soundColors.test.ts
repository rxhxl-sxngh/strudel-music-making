import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessSound, SoundColors } from './soundColors.ts';

const guess = (code: string, string: string, token: string) => guessSound(code, code.indexOf(string), token);

test('a token in s() is its own sound, with the bank of its chain', () => {
  assert.deepEqual(guess('$: s("bd sd").gain(.8)', '"bd', 'sd'), { s: 'sd' });
  assert.deepEqual(guess(`$: sound("bd sd")\n  .bank('tr909')`, '"bd', 'bd'), { s: 'bd', bank: 'tr909' });
});

test('notes, rhythms and effects take the sound of their chain', () => {
  const code = `bass: note("<c2 g1>").struct("x ~ x")\n  .s("808bd").lpf(500)\n\nlead: n("0 2")\n  .color("orange")\n$: "0 4".scale("C:minor").s("piano")`;
  assert.deepEqual(guess(code, '"<c2', 'c2'), { s: '808bd' });
  assert.deepEqual(guess(code, '"x ~', 'x'), { s: '808bd' });
  assert.deepEqual(guess(code, '"0 2', '0'), { note: '0', color: 'orange' });
  assert.deepEqual(guess(code, '"0 4', '4'), { s: 'piano' });
});

test('stack parts keep to themselves, but share what is applied to the stack', () => {
  const code = `$: stack(\n  s("hh*4"), // a "comment"\n  note("c3").s("saw"),\n  note("e3 g3")\n).s("sine")`;
  assert.deepEqual(guess(code, '"hh', 'hh'), { s: 'hh' });
  assert.deepEqual(guess(code, '"c3', 'c3'), { s: 'saw' });
  assert.deepEqual(guess(code, '"e3', 'g3'), { s: 'sine' });
});

test('reaches out of nested calls, and gives up when several sounds share it', () => {
  assert.deepEqual(guess('note("c3").s("saw").sometimes(x => x.add("7"))', '"7', '7'), { s: 'saw' });
  assert.equal(guess('s("bd, hh").gain(".4 .7")', '".4', '.4'), null);
});

test('events of the last run win until the token is retyped', () => {
  const pattern = { queryArc: () => [{ value: { s: 'played' }, context: { locations: [{ start: 3, end: 5 }] } }] };
  const colors = new SoundColors({ colorOf: (h) => h.value.s, guessColor: (g) => g?.s ?? null, idAt: (from) => (from === 3 ? '3:5' : undefined) });
  assert.equal(colors.colorAt('s("bd")', 2, 3, 5, 0), 'bd');
  colors.setPattern('s("bd")', pattern);
  assert.equal(colors.colorAt('s("bd")', 2, 3, 5, 0), 'played');
  assert.equal(colors.colorAt('s("sd")', 2, 3, 5, 0), 'sd');
});
