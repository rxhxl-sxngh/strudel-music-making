import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLayers } from './parseLayers.ts';
import { hexToHsl, nameSound, soundsIn, trackColor, TrackList } from './tracks.ts';

const run = (list: TrackList, code: string) => list.update(parseLayers(code).layers);
const DRUMS = '$: s("bd*4, hh*8").gain(.7)\n';
const BASS = '$: note("<c2 eb2>*2").s("sawtooth").lpf(700)\n';
const CHORDS = '$: chord("<Cm Fm>").voicing().s("sawtooth").room(.5)\n';

test('layers on the same synth get their own colours', () => {
  const [bass, chords] = run(new TrackList(), BASS + CHORDS);
  assert.notEqual(bass.id, chords.id);
  assert.notEqual(trackColor(bass), trackColor(chords));
});

test('adding, removing and moving layers does not repaint the others', () => {
  const list = new TrackList();
  const [drums, bass] = run(list, DRUMS + BASS);
  const slots = [drums.slot, bass.slot];
  const added = run(list, CHORDS + DRUMS + BASS);
  assert.deepEqual([added[1], added[2]], [drums, bass]);
  assert.deepEqual([drums.slot, bass.slot], slots);
  assert.equal(new Set(added.map((t) => t.slot)).size, 3);
  assert.deepEqual(run(list, BASS), [bass]);
  assert.equal(drums.order, Infinity);
});

test('an edited or renamed layer is still the same track', () => {
  const list = new TrackList();
  const [drums, bass] = run(list, DRUMS + BASS);
  // The guessed name, and so the key, changes with the sounds.
  const edited = run(list, DRUMS.replace('hh*8', 'hh*8, cp') + BASS.replace('$:', 'bass:'));
  assert.deepEqual(edited, [drums, bass]);
  assert.equal(bass.name, 'bass');
});

test('of two alike layers, deleting the first leaves the second its colour', () => {
  const list = new TrackList();
  const [, second] = run(list, '$: s("hh*8")\n$: s("hh*4").pan(1)\n');
  assert.deepEqual(run(list, '$: s("hh*4").pan(1)\n'), [second]);
});

test('planning changes nothing, and says what a run will give', () => {
  const list = new TrackList();
  const [drums] = run(list, DRUMS);
  const { layers } = parseLayers(CHORDS + DRUMS);
  const plan = list.plan(layers);
  assert.equal(drums.order, 0);
  assert.deepEqual(plan.map((t) => t.slot), list.update(layers).map((t) => t.slot));
});

test('more layers than colours reuses them evenly', () => {
  const code = Array.from({ length: 16 }, (_, i) => `part${i}: s("x${i}")`).join('\n');
  const slots = run(new TrackList(), code).map((t) => t.slot);
  for (const s of new Set(slots)) assert.equal(slots.filter((x) => x === s).length, 2);
});

test('a colour written in the code wins, and keeps others off its look-alike', () => {
  const list = new TrackList();
  const { layers } = parseLayers(DRUMS + BASS);
  const blue = hexToHsl('#338ced')[0];
  const [drums, bass] = list.update(layers, [undefined, 'dodgerblue'], ([h]) => Math.abs(h - blue) < 5);
  assert.equal(trackColor(bass), 'dodgerblue');
  assert.notEqual(drums.slot, 0);
});

test('drums of one layer are shades, a lone drum has the plain colour', () => {
  const [mixed, lone] = run(new TrackList(), '$: s("bd*4, [- sd]*2, hh*8")\nhats: s("hh*8").bank("tr909")');
  assert.equal(new Set(['bd', 'sd', 'hh'].map((s) => trackColor(mixed, 62, s))).size, 3);
  assert.equal(trackColor(lone, 62, 'hh'), trackColor(lone));
  assert.deepEqual([...soundsIn('note("c e").s("<piano saw>").struct("x*4")')], ['piano', 'saw']);
});

test('names say the layer, unless the sound already does', () => {
  const [a, b, c] = run(new TrackList(), 'bass: note("c2").s("sawtooth")\n$: s("bd, hh")\n$: chord("C").voicing().s("piano")');
  assert.equal(nameSound(a, 'sawtooth'), 'bass · sawtooth');
  assert.equal(nameSound(b, 'bd'), 'bd');
  assert.equal(nameSound(c, 'piano'), 'piano');
  assert.equal(nameSound(null, 'bd'), 'bd');
});
