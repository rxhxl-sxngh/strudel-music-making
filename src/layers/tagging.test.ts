/* Runs songs through Strudel and checks that every event says which layer it is for. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { registerTranspilerPlugin, transpiler } from '@strudel/transpiler';
import { isOnAt, readSong } from '../songmap/model.ts';
import { parseLayers, type Layer } from './parseLayers.ts';
import { TAG, taggingPlugin } from './tagging.ts';

await core.evalScope(core, mini, tonal);
let running: { code: string; layers: Layer[] } | null = null;
registerTranspilerPlugin(taggingPlugin(() => running));
const tag = (i: number, v: any): any =>
  Array.isArray(v) ? v.map((x) => tag(i, x)) : v?.withHap ? v.withHap((h: any) => h.withContext((c: any) => ({ ...c, layer: running!.layers[i] }))) : v;
(globalThis as any)[TAG] = tag;

async function play(code: string, tagged: boolean) {
  running = tagged ? { code, layers: parseLayers(code).layers } : null;
  let error: unknown;
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  return pattern;
}
const events = (pattern: any, from: number, to: number) => pattern.queryArc(from, to).filter((h: any) => h.hasOnset());
const heard = (haps: any[]) => haps.map((h) => JSON.stringify([+h.whole.begin, +h.whole.end, h.value, h.context.locations])).sort();

const VARS = 'const drums = s("bd*4")\nconst bass = note("c2 e2").s("sawtooth")\nconst lead = n("0 2 4").scale("C:minor")\n';
const songs: Record<string, string> = {
  'labels, one without a string of its own': 'const riff = note("c e")\n$: riff.fast(2)\nlow: note(60)\n_off: s("hh")',
  'stack of numbers and shared strings': 'const riff = "0 2 4"\nstack(note(60), n(riff).s("sawtooth"), n(riff).s("triangle"), "c3 e3".note())',
  'arrange with sections in variables': `${VARS}const verse = stack(drums, bass)\nconst chorus = stack(verse, lead)\narrange([2, verse], [3, chorus], [1, drums.fast(2)], [1, silence])`,
  'arrange with sections written out': '$: arrange([2, stack(s("bd*4"), note("c3"))], [2, stack(s("bd*4"), s("hh*8"))]).room(.2)',
  'sections made by a function': `${VARS}const part = (x) => stack(drums.gain(x), bass)\narrange([1, part(.5)], [2, stack(lead, part(1))])`,
  'pick with short properties': `${VARS}const verse = stack(drums, bass)\n"<verse!2 chorus!2>".pick({ verse, chorus: stack(drums, lead) })`,
  'cat of variables': `${VARS}cat(drums, stack(drums, bass), lead)`,
  'labels in a loop': 'for (const x of ["bd", "hh"]) {\n  $: s(x).fast(2)\n}\nbass: note("c2")',
  'a list filled in a loop': `${VARS}const parts = [drums]\nfor (let i = 0; i < 3; i++) parts.push(note(i * 7 + 40).s("sine"))\nstack(...parts, bass)`,
  'map over names': "stack(...['bd', 'hh'].map((x) => s(x).fast(2)))",
  'a list from somewhere': 'function make() { return [s("bd"), s("hh")] }\nstack(...make())',
  'piled up in a loop': 'let song = silence\nfor (const x of ["bd", "hh"]) song = stack(song, s(x))\nsong.fast(2)',
};

for (const [what, code] of Object.entries(songs)) {
  test(`every event knows its layer: ${what}`, async () => {
    const plain = events(await play(code, false), 0, 14);
    const pattern = await play(code, true);
    const { layers } = running!;
    const tagged = events(pattern, 0, 14);
    assert.ok(tagged.length > 0);
    assert.deepEqual(heard(tagged), heard(plain), 'it sounds the same');
    assert.ok(tagged.every((h: any) => layers.includes(h.context.layer)));
    for (const l of layers) assert.equal(tagged.some((h: any) => h.context.layer === l), !l.mutedInCode, l.name);
    // The timeline says the same about who plays when.
    const song = readSong(code)!;
    assert.equal(song.lanes.length, layers.length);
    for (let bar = 0; bar < song.bars; bar++) {
      const now = events(pattern, bar, bar + 1).map((h: any) => h.context.layer);
      layers.forEach((l, i) => assert.equal(isOnAt(song.lanes[i], bar), now.includes(l), `${l.name} in bar ${bar + 1}`));
    }
  });
}
