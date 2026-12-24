import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { starters, starterCode } from '../starters/starters.ts';
import { commonBars, isOnAt, laneOfHap, miniSteps, readSong, stepAt, type Song } from './model.ts';
import { seekTo } from './seek.ts';
import { parseSongLine } from './songLine.ts';

await core.evalScope(core, mini, tonal);

async function play(code: string) {
  let error: unknown;
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  return pattern;
}

const outline = (song: Song | null) => song!.sections.map((s) => `${s.name} ${s.from}-${s.to}`);
const sources = (code: string, song: Song, i: number) => song.sections[i].src.map(([a, b]) => code.slice(a, b));

/** The map must agree with what Strudel really plays: which lane sounds in which bar, over two rounds. */
async function agrees(code: string) {
  const song = readSong(code)!;
  const pattern = await play(code);
  for (let bar = 0; bar < song.bars * 2; bar++) {
    const heard = new Set(
      pattern
        .queryArc(bar, bar + 1)
        .filter((h: any) => h.hasOnset() && h.value.gain !== 0)
        .map((h: any) => laneOfHap(song.lanes, h)),
    );
    song.lanes.forEach((l, i) => assert.equal(isOnAt(l, bar), heard.has(i), `${l.name} in bar ${bar + 1}`));
  }
  return song;
}

test('masks become sections', async () => {
  const code = `drums: s("bd*4")
  .mask("<1!4 0!2 1!2>")

bass: note("<c2 eb2>*8")
  .mask("<0!2 1!2 0!2 1!2>")`;
  const song = await agrees(code);
  assert.equal(song.form, 'song');
  assert.equal(song.bars, 8);
  assert.deepEqual(outline(song), ['A 0-2', 'B 2-4', 'C 4-6', 'B 6-8']);
  assert.deepEqual(song.sections.map((s) => s.playing), [[0], [0, 1], [], [0, 1]]);
  assert.deepEqual(sources(code, song, 1), ['1!4', '1!2']);
});

test('a song line names the sections, as long as the parts fit in it', () => {
  const code = '// song: Intro 2, Drop 2, Outro 2\n\ndrums: s("bd*4").mask("<1!4 0!2>")\nbass: note("c2").mask("<0!2 1!4>")';
  assert.deepEqual(outline(readSong(code)), ['Intro 0-2', 'Drop 2-4', 'Outro 4-6']);
  assert.equal(sources(code, readSong(code)!, 1)[0], 'Drop 2');
  assert.deepEqual(outline(readSong(code.replace('Drop 2', 'Drop 4'))), ['A 0-2', 'B 2-4', 'C 4-6']);
  // Masks that repeat within the song fit too, and so do parts that never pause.
  assert.deepEqual(outline(readSong(code.replace('Outro 2', 'Outro 8'))), ['Intro 0-2', 'Drop 2-4', 'Outro 4-12']);
  assert.deepEqual(outline(readSong('// song: Intro 2, Drop 2\n\ndrums: s("<bd sd hh>")')), ['Intro 0-2', 'Drop 2-4']);
  assert.equal(parseSongLine('// song: a tune I like'), null);
});

test('a part that is masked out everywhere is silent', async () => {
  const song = await agrees('a: s("bd").mask("<0!8>")\nb: s("hh")');
  assert.deepEqual(song.sections.map((x) => x.playing), [[1]]);
});

test('arrange with named parts', async () => {
  const code = `const verse = s("bd sd")
const chorus = s("bd*4, hh*8")
const long = 2 * 2
$: arrange(
  [long, verse],
  [2, chorus], // big chorus
  [1, silence],
)`;
  const song = await agrees(code);
  assert.deepEqual(outline(song), ['A 0-4', 'B 4-6', 'C 6-7'], 'a silent bar has no name, so letters');
  const loud = code.replace('  [1, silence],\n', '');
  assert.deepEqual(outline(await agrees(loud)), ['verse 0-4', 'big chorus 4-6']);
  assert.deepEqual(sources(loud, readSong(loud)!, 1), ['[2, chorus]']);
});

test('pick by name leads to the definition', async () => {
  const code = `drums: "<verse!2 drop!2 verse>".pick({
  verse: s("bd sd"),
  drop: s("bd*4"),
})`;
  const song = await agrees(code);
  assert.deepEqual(outline(song), ['verse 0-2', 'drop 2-4', 'verse 4-5']);
  assert.equal(song.sections[0].key, song.sections[2].key);
  assert.deepEqual(sources(code, song, 1), ['drop: s("bd*4")']);
});

test('stack with something chained onto it', async () => {
  const song = await agrees('stack(s("bd*4"), s("hh*8").mask("<0 1>"))\n  .mask("<1!3 0>")');
  assert.deepEqual(outline(song), ['A 0-1', 'B 1-2', 'A 2-3', 'C 3-4']);
});

test('slow, fast, /n and gain change the timing the way Strudel does', async () => {
  assert.equal((await agrees('a: s("bd").mask("<1 0>/4")')).bars, 8);
  assert.equal((await agrees('a: s("bd").mask("<1 0>".slow(4))')).bars, 8);
  assert.equal((await agrees('a: s("bd*2").mask("<1!4 0!4>").fast(2)')).bars, 4);
  assert.equal((await agrees('a: s("bd hh").gain("<0!2 1!2>")')).bars, 4);
  assert.equal((await agrees('a: s("bd").mask("<0@3 [1 0]>")')).bars, 4);
  assert.equal((await agrees('a: cat(s("bd"), "~", s("sd"))')).bars, 3);
});

test('a loop shows one block per bar, and what changes in it', async () => {
  const code = `drums: s("bd*4")\nbass: note("<c2 eb2 f2 g2>*2")\nchords: chord("<Cm7 Fm7>").voicing()`;
  const song = await agrees(code);
  assert.equal(song.form, 'loop');
  assert.deepEqual(outline(song), ['1 0-1', '2 1-2']);
  assert.deepEqual(sources(code, song, 1), ['f2', 'Fm7']);
  assert.equal(song.lanes[0].main, null);
});

test('steps line up with the events they make', async () => {
  for (const s of starters) {
    const code = starterCode(s);
    const song = readSong(code)!;
    assert.equal(song.bars, 4, s.name);
    const pattern = await play(code);
    for (const h of pattern.queryArc(0, 8).filter((x: any) => x.hasOnset())) {
      const lane = song.lanes[laneOfHap(song.lanes, h)];
      if (!lane.main) continue;
      const step = stepAt(lane.main, h.whole.begin.valueOf());
      assert.ok(h.context.locations.some((l: any) => l.start >= step.src[0] && l.end <= step.src[1]), `${s.name} ${lane.name}`);
    }
  }
});

test('code the map cannot follow', () => {
  assert.equal(readSong('$: s("bd'), null);
  assert.equal(readSong(''), null);
  assert.equal(readSong('$: s("bd*4, hh*8")')!.bars, 1);
  // Time is bent here, so no steps are claimed.
  assert.equal(readSong('$: note("<c d e f>").ribbon(2, 1)')!.lanes[0].main, null);
  assert.equal(readSong('$: note("<c d e f>").fast("<1 2>")')!.lanes[0].main?.bars ?? 0, 0);
});

test('small parts', () => {
  assert.equal(miniSteps('a b'), null);
  assert.equal(miniSteps('<a b c d>*8'), null);
  assert.deepEqual(miniSteps('<a [b c]!2 ~>', 10)!.steps.map((s) => [s.label, s.from, s.to, s.src[0], s.off]), [
    ['a', 0, 1, 12, false],
    ['b c', 1, 3, 14, false],
    ['~', 3, 4, 22, true],
  ]);
  assert.equal(commonBars([4, 6], 64), 12);
  assert.equal(commonBars([1.5], 64), 3);
  assert.equal(commonBars([5, 7, 9], 64), null);
  assert.equal(commonBars([], 64), 1);
  const drifting = readSong('a: note("<c d e f g>")\nb: note("<c d e f g a b>")\nc: note("<c d e f g a b c5 d5>")')!;
  assert.deepEqual([drifting.bars, drifting.drifts], [9, true]);
});

test('seeking moves by whole bars, so the beat carries on', () => {
  const scheduler = { started: true, checkpoint: { cycles: core.Fraction(0.5), seconds: 3 }, lastBegin: 5.25, lastEnd: 5.35, now: () => scheduler.lastBegin + 0.05 };
  const drawer = { visibleHaps: [], lastFrame: 1, drawTime: [-2, 2] as [number, number], invalidate() {} };
  seekTo(scheduler, drawer, 16);
  assert.ok(Math.abs(scheduler.now() - 16.3) < 1e-9);
  assert.equal(scheduler.checkpoint.cycles, 11.5);
  seekTo(scheduler, drawer, 0);
  assert.ok(Math.abs(scheduler.now() - 0.3) < 1e-9);
  scheduler.started = false;
  seekTo(scheduler, drawer, 8);
  assert.equal(scheduler.lastEnd, 8);
});
