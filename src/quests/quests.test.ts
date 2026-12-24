import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { valueToMidi } from '../pianoroll/pitch.ts';
import { answerText, applySolution, BPM, findLayer, questCode, quests, solvedLayers } from './quests.ts';
import { barRanges, capturePatterns, checkQuest, eventsOf, position, type Layers } from './check.ts';

await core.evalScope(core, mini, tonal);

/** Runs a whole program the way the editor does and collects each labelled layer's events. */
async function run(code: string, bars: number): Promise<Layers> {
  let found = new Map<string, any>();
  let error: unknown;
  const repl = core.repl({
    onSchedule: () => {},
    getTime: () => 0,
    transpiler,
    onEvalError: (e: unknown) => (error = e),
    beforeEval: () => void (found = capturePatterns(core.Pattern)),
  });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  if (!found.size) found.set('', pattern);
  return new Map([...found].map(([id, p]) => [id, eventsOf(p, bars, valueToMidi)]));
}

const program = (blocks: Record<string, string>) =>
  Object.entries(blocks).map(([l, c]) => `${l}: ${c}`).join('\n\n');

async function results(index: number, code: string) {
  const q = quests[index];
  return checkQuest(q, await run(program(solvedLayers(index)), q.bars), await run(code, q.bars));
}
const passes = async (index: number, code: string) => (await results(index, code)).every((r) => r.pass);
const at = (id: string) => quests.findIndex((q) => q.id === id);

let journey: string | undefined;
for (const [i, q] of quests.entries()) {
  test(`${i + 1}. ${q.title}`, async () => {
    const fresh = questCode(i);
    assert.ok(!(await passes(i, fresh)), 'starts out failing');
    assert.match(fresh, new RegExp(`// TODO \\(quest ${i + 1}\\).*\\n${q.layer}:`));
    const solved = applySolution(fresh, i);
    assert.doesNotMatch(solved, /TODO/);
    for (const r of await results(i, solved)) assert.ok(r.pass, `${r.lane.name}: ${r.message}`);
    assert.ok(answerText(i).length > 0);

    // Playing straight through, the player's own code carries into the next quest.
    const carried = questCode(i, journey);
    assert.equal(carried, fresh);
    journey = applySolution(carried, i);
  });
}

test('any code that makes the same events passes', async () => {
  assert.ok(await passes(at('kick'), 's("bd*4")'));
  assert.ok(await passes(at('kick'), 'drums: s("bd").fast(4).bank("RolandTR909")'));
  assert.ok(await passes(at('offbeat-hats'), '$: s("808bd*4")\n$: s("sd*2").late(.25)\n$: s("hh*4").late(1/8)'));
  assert.ok(await passes(at('bass-bounce'), 'low: note("<c2 ab1 eb2 bb1>*4").late(1/8).s("triangle")') === false);
  assert.ok(await passes(at('bass-bounce'), 'low: note("<c2 ab1 eb2 bb1>").struct("~ x ~ x ~ x ~ x")'));
  assert.ok(await passes(at('chords'), '$: note("<[c3,eb3,g3] [ab3,c4,eb4] [eb3,g3,bb3] [bb3,d4,f4]>")'));
  assert.ok(await passes(at('melody'), '$: note("c4 eb4 g4 bb4")'));
});

test('failures say what is wrong and where', async () => {
  const [kick, clap] = await results(at('backbeat'), 's("bd*4, cp ~ ~ cp")');
  assert.equal(kick.message, 'all 4 hits match');
  assert.equal(clap.message, '1 of 2, missing at beat 2; unexpected at beat 1');
  const filter = (await results(at('bass-filter'), 'bass: note("<c2 ab1 eb2 bb1>").struct("[~ x]*4").lpf(3000)'))[1];
  assert.equal(filter.message, 'expected 200–800 Hz, got 3000');
  const song = await results(at('song'), questCode(at('song')));
  assert.equal(song[1].message, 'expected bars 3–8, got 1–8');
  assert.ok(!(await passes(at('kick'), 'silence')));
});

test('positions and bar ranges read like music', () => {
  assert.equal(position(0.375, 1), 'beat 2½');
  assert.equal(position(2 + 1 / 12, 4), 'bar 3, beat 1⅓');
  assert.equal(position(0.99999999, 2), 'bar 2, beat 1');
  assert.equal(barRanges([true, true, false, true]), '1–2, 4');
});

test('finding and replacing a layer leaves the rest of the code alone', () => {
  const code = 'setcpm(28)\n\ndrums: s("bd")\n  .gain(.5)\n\n// my bass\nbass: note("c2")\n\nconst x = 1\n';
  const d = findLayer(code, 'drums')!;
  assert.equal(code.slice(d.start, d.end), 's("bd")\n  .gain(.5)');
  const b = findLayer(code, 'bass')!;
  assert.equal(code.slice(b.start, b.end), 'note("c2")');
  const out = applySolution(code, 0);
  assert.match(out, /drums: s\("bd bd bd bd"\)\n\n\/\/ my bass\nbass: note\("c2"\)\n\nconst x = 1/);
});

test('the header sets the tempo', () => assert.ok(questCode(0).includes(`setcpm(${BPM}/4)`)));
