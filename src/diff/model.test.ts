import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import { diffNotes, isEdit, notesOf, summarize, untouched, LOOKAHEAD } from './model.ts';

const { mini: m } = mini as any;
const { note, s, n } = core as any;
const identify = (hap: any) => ({ name: String(hap.value.s ?? 'note'), midi: typeof hap.value.note === 'number' ? hap.value.note : null });
const compare = (a: any, b: any, from = 0) =>
  diffNotes(notesOf(a, from, from + LOOKAHEAD, identify), notesOf(b, from, from + LOOKAHEAD, identify), from);
const starts = (notes: any[]) => notes.map((x) => x.at).sort();

test('same pattern: no difference', () => {
  const d = compare(s(m('bd sd')), s(m('bd sd')));
  assert.deepEqual([d.added, d.removed, d.altered, d.kept], [[], [], [], 1]);
});

test('added and removed notes of one loop', () => {
  const d = compare(s(m('bd sd bd sd')), s(m('bd cp bd bd')));
  assert.deepEqual(d.added.map((x) => `${x.at} ${x.name}`), ['0.25 cp', '0.75 bd']);
  assert.deepEqual(d.removed.map((x) => `${x.at} ${x.name}`), ['0.25 sd', '0.75 sd']);
  assert.equal(d.to, 1);
});

test('a changed setting is altered, not added and removed', () => {
  const d = compare(s(m('bd')).gain(0.5), s(m('bd')).gain(0.8));
  assert.equal(d.added.length + d.removed.length, 0);
  assert.deepEqual(d.altered[0].changes, { gain: [0.5, 0.8] });
  assert.deepEqual(summarize(d, String), [{ kind: 'altered', name: 'bd', count: 1, detail: 'gain 0.5 → 0.8' }]);
});

test('a changed pitch is one note out, one in', () => {
  const d = compare(note(m('60 62')).s('piano'), note(m('60 64')).s('piano'));
  assert.deepEqual([d.added.map((x) => x.midi), d.removed.map((x) => x.midi)], [[64], [62]]);
});

test('an edit in a later loop is found and only that stretch is reported', () => {
  const d = compare(s(m('<bd bd bd sd>')), s(m('<bd bd bd cp>')));
  assert.equal(d.to, 4);
  assert.deepEqual(starts(d.added), [3]);
});

test('doubling a note adds one copy', () => {
  const d = compare(s(m('bd')), s(m('[bd, bd]')));
  assert.deepEqual([d.added.length, d.removed.length], [1, 0]);
});

test('starting mid-loop ignores notes already played', () => {
  const d = compare(s(m('bd sd')), s(m('cp sd')), 0.5);
  assert.deepEqual(starts(d.added), [1]);
  assert.equal(d.to, 1.5);
});

test('sample variant counts as a setting', () => {
  const d = compare(s(m('hh')), s(m('hh')).n(3));
  assert.deepEqual(d.altered[0].changes, { n: [undefined, 3] });
  assert.ok(n);
});

test('a different song is not an edit', () => {
  const d = compare(s(m('bd*4')), s(m('hh cp hh')));
  assert.equal(isEdit('$: s("bd*4").gain(2)', 'drums: note("c e g")', d), false);
  assert.equal(isEdit('$: s("bd*4").gain(2)', '$: s("hh cp hh").gain(2)', d), true);
  assert.equal(untouched('abc', 'abc'), 1);
});

test('settings are listed under the name people type', () => {
  const d = compare(s(m('bd')).lpf(600), s(m('bd')).lpf(1200));
  assert.deepEqual(d.altered[0].changes, { lpf: [600, 1200] });
});

test('a layer that swaps its synth keeps its notes, and same-named layers stay apart', () => {
  const inLane = (lane: string) => (hap: any) => ({ name: 'melody', lane, midi: hap.value.note, sound: hap.value.s });
  const notes = (sound: string, lane: string) => notesOf(note(m('60 62')).s(sound), 0, LOOKAHEAD, inLane(lane));
  const swapped = diffNotes(notes('sawtooth', 'a'), notes('square', 'a'), 0);
  assert.equal(swapped.added.length + swapped.removed.length, 0);
  assert.deepEqual(summarize(swapped, String), [{ kind: 'altered', name: 'melody', count: 2, detail: 'sound sawtooth → square' }]);
  assert.equal(diffNotes(notes('square', 'a'), notes('square', 'b'), 0).kept, 0);
});
