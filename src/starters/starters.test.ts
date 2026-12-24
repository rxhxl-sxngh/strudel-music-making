import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { starters, starterCode, isStarterCode } from './starters.ts';

await core.evalScope(core, mini, tonal);

/** Evaluates code the way the editor does and returns the playing pattern. */
async function play(code: string) {
  let error: unknown;
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  return { pattern, cps: repl.scheduler.cps as number };
}

const notesOf = (haps: any[]) => haps.map((h) => h.value.note).filter((n) => n !== undefined);

for (const s of starters) {
  test(`${s.name}: whole song evaluates at its tempo`, async () => {
    const code = starterCode(s);
    assert.ok(isStarterCode(code));
    const { pattern, cps } = await play(code);
    assert.ok(Math.abs(cps - s.bpm / 4 / 60) < 1e-9, `cps ${cps}`);
    assert.ok(pattern.queryArc(0, 4).length > 0);
  });

  for (const layer of s.layers) {
    test(`${s.name} / ${layer.label}: makes sound every bar it should`, async () => {
      assert.equal(layer.label, layer.label.toLowerCase());
      const { pattern } = await play(`${layer.label}: ${layer.code}`);
      const haps = pattern.queryArc(0, 4).filter((h: any) => h.hasOnset());
      assert.ok(haps.length >= 2, 'too few events');
      for (const h of haps) assert.ok(h.value.s, 'every event names a sound');
      const notes = notesOf(haps);
      if (layer.role === 'drums') assert.equal(notes.length, 0);
      else assert.ok(notes.length > 0, 'pitched layers produce notes');
      if (layer.role === 'chords') {
        const onsets = new Set(haps.map((h: any) => h.whole.begin.valueOf()));
        assert.ok(haps.length >= onsets.size * 3, 'chords stack at least three notes');
      }
      // Each bar of the four-bar loop has something in it (except a deliberate rest bar in a melody).
      const bars = new Set(haps.map((h: any) => Math.floor(h.whole.begin.valueOf())));
      assert.ok(bars.size >= (layer.role === 'lead' ? 3 : 4), `plays in bars ${[...bars]}`);
    });
  }
}

test('music starts within the first few lines, before the explanations', () => {
  for (const s of starters) {
    const lines = starterCode(s).split('\n');
    assert.ok(lines.findIndex((l) => l.startsWith('drums:')) <= 4, s.name);
  }
});

test('comments wrap by hand on a laptop and are left to the editor on a phone', () => {
  for (const s of starters) {
    const comments = (code: string) => code.split('\n').filter((l) => l.startsWith('//'));
    assert.ok(comments(starterCode(s)).every((l) => l.length <= 57));
    assert.equal(comments(starterCode(s, true)).length, 2 + 2 * s.layers.length);
    assert.ok(isStarterCode(starterCode(s, true)));
  }
});

test('every starter has drums, bass, chords and melody', () => {
  for (const s of starters) assert.deepEqual(s.layers.map((l) => l.label), ['drums', 'bass', 'chords', 'melody']);
});

test('what a comment tells you to change is there to be changed', () => {
  for (const s of starters) {
    for (const l of s.layers) {
      for (const [, old] of l.tryThis.matchAll(/(?:change|replace|swap) "([^"]+)"/g)) assert.ok(l.code.includes(old), `${s.name}, ${l.label}: ${old}`);
    }
  }
});
