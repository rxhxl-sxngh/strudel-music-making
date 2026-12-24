import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { valueToMidi } from '../pianoroll/pitch.ts';
import { answerText, applySolution, findLayer, isQuestCode, questCode, quests, setOf, sets, solvedLayers } from './quests.ts';
import { barRanges, barsToHear, capturePatterns, checkQuest, eventsOf, position, type Layers } from './check.ts';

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
  const bars = barsToHear(q);
  return checkQuest(q, await run(program(solvedLayers(index)), bars), await run(code, bars));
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
    const carried = questCode(i, i === setOf(i).first ? undefined : journey);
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

test('each set has a song of its own, which its header tells apart and gives a tempo', () => {
  for (const s of sets) {
    const code = questCode(s.first);
    assert.ok(code.includes(`setcpm(${s.bpm}/4)`));
    for (const other of sets) assert.equal(isQuestCode(code, other.first), other === s);
    for (let i = s.first; i <= s.last; i++) assert.equal(setOf(i), s);
  }
});

test('ids are what progress is saved under: unique, and the first twelve stay as they are', () => {
  const ids = quests.map((q) => q.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.slice(0, 12), ['kick', 'backbeat', 'offbeat-hats', 'bass-roots', 'bass-bounce', 'bass-filter', 'chords', 'chord-rhythm', 'melody', 'answer', 'fill', 'song']);
});

/** The quest's own song with one layer written differently. */
const instead = (id: string, layers: Record<string, string>) => program({ ...solvedLayers(at(id)), ...layers });
const BEAT = 's("bd(3,8), ~ cp ~ cp, rm(3,8,1)")';
const CHORDS = 'chord("<Dm Bb Gm A>").voicing().struct("[~ x]*4").s("sawtooth")';

const right: [string, string, Record<string, string>][] = [
  ['accents', 'velocity', { hats: 's("hh*16").velocity("[1 .5]*8")' }],
  ['accents', 'two layers', { hats: 's("hh*8").gain(.8)', soft: 's("hh*8").late(1/16).gain(.3)' }],
  ['accents', 'a pattern of four volumes', { hats: 's("hh*16").gain("[.9 .2 .6 .2]*4")' }],
  ['swing', 'swingBy, less', { hats: 's("hh*16").swingBy(1/6, 8)' }],
  ['swing', 'swingBy, more', { hats: 's("hh*16").swingBy(1/2, 8)' }],
  ['swing', 'by hand', { hats: 's("hh*8")', other: 's("hh*8").late(1/12)' }],
  ['swing', 'as uneven steps', { hats: 's("[hh@2 hh]*8")' }],
  ['chance', 'a question mark', { hats: 's("hh*16?")' }],
  ['chance', 'a question mark with odds, not swung', { hats: 's("hh*16?0.25")' }],
  ['chance', 'little', { hats: 's("hh*16").degradeBy(.1)' }],
  ['chance', 'only the quiet ones', { hats: 's("hh*8, [~ hh]*8?")' }],
  ['chance', 'sometimes', { hats: 's("hh*16").sometimesBy(.3, x => x.gain(0))' }],
  ['interlock', 'written out', { beat: 's("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, ~ rm ~ ~ rm ~ ~ rm")' }],
  ['interlock', 'shifted copy', { rims: 's("rm(3,8)").late(1/8)', beat: 's("bd(3,8), ~ cp ~ cp")' }],
  ['pattern-numbers', 'two rhythms', { bass: 'note("<d2 bb1 g1 a1>").struct("<x(3,8) x(5,8)>")' }],
  ['every-fourth', 'silence at the end', { beat: `${BEAT}.lastOf(4, x => x.mask("1 1 1 0"))` }],
  ['every-fourth', 'only the sound', { beat: `${BEAT}.lastOf(4, x => x.speed(2))` }],
  ['every-fourth', 'by hand', { beat: 's("bd(3,8), <[~ cp ~ cp]!3 [~ cp cp*2 cp*4]>, rm(3,8,1)")' }],
  ['every-fourth', 'when', { beat: `${BEAT}.when("<0 0 0 1>", x => x.rev())` }],
  ['drift', 'angle brackets', { melody: 'n("<0 2 3>*4").scale("D4:minor:pentatonic")' }],
  ['drift', 'slow', { melody: 'note("[d4 g4 a4]*4").slow(3)' }],
  ['echo-copy', 'in the scale', { melody: 'n("{0 2 3}%4").off(1/8, add(n(5))).scale("D4:minor:pentatonic")' }],
  ['echo-copy', 'quieter copy', { melody: 'n("{0 2 3}%4").scale("D4:minor:pentatonic").off(1/8, x => x.transpose(12).gain(.3))' }],
  ['turns', 'other notes', { answer: 'note("d3 f3 ~ a3").mask("<0 1>")' }],
  ['turns', 'as one line', { answer: 'note("<~ [d3 f3]>")' }],
  ['home', 'as notes', { chords: 'note("<[d3,f3,a3] [bb2,d3,f3] [g2,bb2,d3] [a2,c#3,e3]>").struct("[~ x]*4")' }],
  ['rise', 'steps', { chords: `${CHORDS}.lpf("<300 500 800 1200 1800 2400 3000 4000>")` }],
  ['rise', 'rangex', { chords: `${CHORDS}.lpf(saw.slow(8).rangex(200, 5000))` }],
  ['drop', 'other ways to be silent', { hats: 's("hh*16").degradeBy(.2).mask("<1 1 1 1 1 1 1 0>")', bass: 'cat(...Array(7).fill(note("d2*2")), silence)' }],
];
for (const [id, how, layers] of right) {
  test(`${id}: accepts ${how}`, async () => {
    for (const r of await results(at(id), instead(id, layers))) assert.ok(r.pass, `${r.lane.name}: ${r.message}`);
  });
}

const wrong: [string, Record<string, string>, RegExp][] = [
  ['accents', { hats: 's("hh*16")' }, /^0 of 8 pairs/],
  ['accents', { hats: 's("hh*16").gain(".7 .3")' }, /^0 of 8 pairs/],
  ['accents', { hats: 's("hh*16").gain("[.3 .7]*8")' }, /^0 of 8 pairs/],
  ['accents', { hats: 's("hh*8")' }, /^8 of 16 hats are playing/],
  ['swing', { hats: 's("hh*16")' }, /^not late enough at beat 1¼$/],
  ['swing', { hats: 's("hh*16").swing(4)' }, /should be on the grid, but it is late at beat 1/],
  ['swing', { hats: 's("hh*16").late(1/40)' }, /should be on the grid/],
  ['swing', { hats: 'silence' }, /^no hats/],
  ['chance', { hats: 's("hh*16")' }, /100% of the hats played. Drop some more/],
  ['chance', { hats: 's("hh*16").degradeBy(.8)' }, /Drop fewer/],
  ['chance', { hats: 's("<[hh*8] [hh*16]>")' }, /only 2 different ways/],
  ['chance', { hats: 's("hh ~ hh hh")' }, /Drop fewer/],
  ['interlock', { beat: 's("bd(3,8), ~ cp ~ cp, rm(3,8)")' }, /missing at/],
  ['every-fourth', { beat: BEAT }, /^bar 4 is the same as bar 3$/],
  ['every-fourth', { beat: `${BEAT}.every(4, x => x.ply(2))` }, /unexpected at bar 1/],
  ['every-fourth', { beat: `${BEAT}.ply(2)` }, /unexpected at/],
  ['drift', { melody: 'n("0 2 3 0").scale("D4:minor:pentatonic")' }, /missing at/],
  ['home', { chords: 'chord("<Dm Bb Gm Am>").voicing().struct("[~ x]*4")' }, /missing at bar 4/],
  ['rise', { chords: `${CHORDS}` }, /^expected \.lpf/],
  ['rise', { chords: `${CHORDS}.lpf(900)` }, /^it stays at 900 Hz$/],
  ['rise', { chords: `${CHORDS}.lpf(saw.range(300, 4000))` }, /^it (stays|only)|it should/],
  ['rise', { chords: `${CHORDS}.lpf(saw.range(300, 4000).slow(4))` }, /^it falls again in bar 5$/],
  ['rise', { chords: `${CHORDS}.lpf(saw.range(300, 8000).slow(16))` }, /back down in bar 9/],
  ['rise', { chords: `${CHORDS}.lpf(sine.range(300, 4000).slow(8))` }, /falls again/],
  ['drop', { beat: `${BEAT}.mask("<1!3 0>")` }, /expected bars 1–7, got 1–3, 5–7/],
];
for (const [id, layers, says] of wrong) {
  test(`${id}: ${Object.values(layers)[0].slice(-45)} fails with ${says}`, async () => {
    const failed = (await results(at(id), instead(id, layers))).filter((r) => !r.pass);
    assert.ok(failed.some((r) => says.test(r.message)), failed.map((r) => r.message).join(' | ') || 'it passed');
  });
}

test('dice are judged by their odds, so every roll of fair code passes', async () => {
  const q = quests[at('chance')];
  // Shifting the pattern in time rolls new dice.
  for (let i = 0; i < 40; i++) {
    for (const drop of [0.1, 0.25, 0.5]) {
      const code = `hats: s("hh*16").degradeBy(${drop}).early(${i * 100})`;
      const [r] = checkQuest(q, new Map(), await run(code, barsToHear(q)));
      assert.ok(r.pass, `${drop} ${i}: ${r.message}`);
    }
  }
});
