import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLayers, layerAt, guessName } from './parseLayers.ts';

test('labelled blocks', () => {
  const code = `setcpm(30)
// kick and snare
$: s("bd*2 sd")
lead: note("c e g").s("sawtooth")
_pad: note("<c3 e3>").s("triangle")
$: n("0 2").s("piano")`;
  const r = parseLayers(code);
  assert.equal(r.kind, 'labels');
  assert.deepEqual(
    r.layers.map((l) => [l.name, l.mutedInCode, l.nameGuessed]),
    [
      ['kick and snare', false, false],
      ['lead', false, false],
      ['pad', true, false],
      ['piano melody', false, true],
    ],
  );
  assert.equal(r.layers[0].text, 's("bd*2 sd")');
  assert.equal(layerAt(r.layers, code.indexOf('sd")')), 0);
  assert.equal(layerAt(r.layers, code.indexOf('"c e g"')), 1);
  assert.equal(layerAt(r.layers, 0), -1);
});

test('stack arguments with comments, strings and nesting', () => {
  const code = `setcps(0.5)
stack(
  s("bd, hh*4").bank("tr909"), // beat
  note("c2 [eb2, g2]").s("sawtooth").lpf(sine.range(200, 2000)),
  // keys
  n("<0 3>").scale('C:minor').s("piano"),
  s("cp(3,8)")
).room(0.2)`;
  const r = parseLayers(code);
  assert.equal(r.kind, 'stack');
  assert.deepEqual(
    r.layers.map((l) => l.name),
    ['beat', 'sawtooth melody', 'keys', 'cp'],
  );
  assert.equal(layerAt(r.layers, code.indexOf('"cp(3,8)"') + 1), 3);
});

test('single labelled stack expands to its arguments', () => {
  const r = parseLayers(`$: stack(s("bd sd"), note("c3 e3").s("square"))`);
  assert.equal(r.kind, 'stack');
  assert.equal(r.layers.length, 2);
  assert.equal(r.layers[0].name, 'drums (bd sd)');
});

test('no layers', () => {
  assert.equal(parseLayers(`s("bd sd").fast(2)`).kind, 'none');
  assert.equal(parseLayers(`x.stack(a, b)`).kind, 'none');
});

test('keys stay stable and unique', () => {
  const r = parseLayers(`$: s("bd")\n$: s("bd")\nhats: s("hh*8")`);
  assert.deepEqual(r.layers.map((l) => l.key), ['name:bd', 'name:bd#1', 'label:hats']);
});

test('guessName', () => {
  assert.equal(guessName(`note("c2 g1").s("sawtooth")`), 'sawtooth melody');
  assert.equal(guessName(`note("c2 g1")`), 'bass');
  assert.equal(guessName(`chord("<C Am>").voicing()`), 'chords');
  assert.equal(guessName(`sine.range(0,1)`), null);
});

test('a stack of variables goes by their names, and their code belongs to the layers', () => {
  const code = 'const beat = "bd*4"\nconst drums = s(beat)\nconst bass = note("c2").s("sawtooth") // low\nstack(drums, bass.fast(2), s("hh"))';
  const { kind, layers } = parseLayers(code);
  assert.equal(kind, 'stack');
  assert.deepEqual(layers.map((l) => l.name), ['drums', 'bass', 'hh']);
  assert.equal(layerAt(layers, code.indexOf('bd*4')), 0);
  assert.equal(layerAt(layers, code.indexOf('c2')), 1);
  assert.equal(layerAt(layers, code.indexOf('hh')), 2);
});

test('a stack kept for one section is not the whole song', () => {
  const verse = 'const verse = stack(s("bd"), s("cp"))\n';
  assert.equal(parseLayers(`${verse}arrange([4, verse], [4, s("hh")])`).kind, 'none');
  assert.equal(parseLayers(`${verse}verse.room(.2)`).layers.length, 2);
});

test('a stack of an unknown number of parts is one layer', () => {
  const { kind, layers } = parseLayers('const parts = [s("bd"), s("hh")]\n$: stack(...parts)');
  assert.deepEqual([kind, layers.length], ['labels', 1]);
});
