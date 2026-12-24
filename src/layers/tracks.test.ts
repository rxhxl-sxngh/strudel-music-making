import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLayers } from './parseLayers.ts';
import { COLORS, hexToHsl, nameSound, soundsIn, trackColor, TrackList } from './tracks.ts';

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

test('the colours can be told apart with colour-blind eyes', () => {
  // What each kind of eye sees of linear red, green and blue (Machado et al. 2009).
  const eyes = {
    green: [[0.367, 0.861, -0.228], [0.28, 0.673, 0.047], [-0.012, 0.043, 0.969]],
    red: [[0.152, 1.053, -0.205], [0.115, 0.786, 0.099], [-0.004, -0.048, 1.052]],
  };
  const linear = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const times = (m: number[][], v: number[]) => m.map((row) => row.reduce((sum, x, i) => sum + x * v[i], 0));
  const oklab = (rgb: number[]) =>
    times(
      [[0.2105, 0.7936, -0.0041], [1.978, -2.4286, 0.4506], [0.0259, 0.7828, -0.8087]],
      times([[0.4122, 0.5363, 0.0514], [0.2119, 0.6807, 0.1074], [0.0883, 0.2817, 0.63]], rgb.map((c) => Math.min(1, Math.max(0, c)))).map(Math.cbrt),
    );
  for (const [eye, matrix] of Object.entries(eyes)) {
    const seen = COLORS.map((c) => oklab(times(matrix, linear(c))));
    seen.forEach((a, i) =>
      seen.slice(0, i).forEach((b, j) => {
        const apart = 100 * Math.hypot(...a.map((x, k) => x - b[k]));
        assert.ok(apart > (i < 5 ? 11 : 6), `${COLORS[i]} and ${COLORS[j]} without ${eye}: ${apart.toFixed(1)}`);
      }),
    );
  }
});
