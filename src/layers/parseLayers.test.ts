import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameCopies } from './copies.ts';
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
  assert.deepEqual(names(`${verse}arrange([4, verse], [4, s("hh")])`), ['bd', 'cp', 'hh']);
  assert.equal(parseLayers(`${verse}verse.room(.2)`).layers.length, 2);
});

const names = (code: string) => parseLayers(code).layers.map((l) => l.name);
const VARS = 'const drums = s("bd*4")\nconst bass = note("c2 e2").s("sawtooth") // low\nconst lead = n("0 2 4").scale("C:minor")\n';

test('sections made of variables: every variable is one layer, wherever it plays', () => {
  const code = `${VARS}const verse = stack(drums, bass)\nconst chorus = stack(verse, lead.fast(2))\narrange([4, verse], [4, chorus], [2, drums.gain(.5)])`;
  const { kind, layers } = parseLayers(code);
  assert.equal(kind, 'arranged');
  assert.deepEqual(layers.map((l) => [l.name, l.key, l.text]), [
    ['drums', 'name:drums', 's("bd*4")'],
    ['bass', 'name:bass', 'note("c2 e2").s("sawtooth")'],
    ['lead', 'name:lead', 'n("0 2 4").scale("C:minor")'],
  ]);
  // The cursor in a place that uses a layer is in that layer too.
  assert.equal(layerAt(layers, code.indexOf('lead.fast') + 6), 2);
  for (const song of [`$: ${'arrange([4, drums], [4, stack(drums, bass)])'}`, '"<a!2 b>".pick({ a: drums, b: stack(drums, bass) })', 'const part = (x) => stack(drums.gain(x), bass)\narrange([2, part(.5)], [2, part(1)])']) {
    assert.deepEqual(names(VARS + song), ['drums', 'bass'], song);
  }
});

test('a labelled part that takes turns with itself stays one layer', () => {
  assert.deepEqual(names('tune: cat(n("0 2"), n("4 5"))'), ['tune']);
  assert.deepEqual(names('arrange([4, "c e"], [4, "g"]).note()'), []);
});

test('lists and loops', () => {
  const { layers } = parseLayers(`${VARS}const parts = [drums, bass]\nparts.push(lead)\nfor (const i of [1, 2]) parts.push(note(i * 7).s("sine"))\nstack(...parts)`);
  assert.deepEqual(layers.map((l) => [l.name, !!l.copies]), [['drums', false], ['bass', false], ['lead', false], ['sine melody', true]]);
  assert.deepEqual(names('for (const x of ["bd", "hh"]) {\n  $: s(x)\n}\nbass: note("c2")'), ['loop', 'bass']);
  assert.deepEqual(names('bass: note("c2")\nfor (const x of ["bd", "hh"]) {\n  $: s(x)\n}'), ['bass', 'loop']);
  assert.deepEqual(names('s("bd").p("kick")\ns("hh").p("hats")'), ['kick', 'hats']);
  assert.deepEqual(names('let song = s("cp")\nfor (const x of ["bd", "hh"]) song = stack(song, s(x))\nsong'), ['cp', 'loop']);
  assert.equal(parseLayers('stack(...makeThem())').layers[0].list, true);
  // A label's code ends where a loop with labels of its own begins.
  assert.equal(parseLayers('bass: note("c2")\nfor (const x of ["bd"]) { $: s(x) }').layers[0].text, 'note("c2")');
});

test('names for what a loop made', () => {
  const [loop] = parseLayers('stack(...list.map((x) => s(x)))').layers;
  const made = (sounds: string[][]) => nameCopies(loop, sounds).map((l) => l.name);
  assert.deepEqual(made([['bd'], ['hh']]), ['bd', 'hh']);
  assert.deepEqual(made([['bd'], ['bd']]), ['bd 1', 'bd 2']);
  assert.deepEqual(made([['bd', 'sd'], []]), ['loop 1', 'loop 2']);
  assert.deepEqual(made(Array(20).fill(['bd'])), ['loop ×20']);
  const keys = nameCopies(loop, [['bd'], ['hh']]).map((l) => l.key);
  assert.equal(new Set(keys).size, 2);
});
