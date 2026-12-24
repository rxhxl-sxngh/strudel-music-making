import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { examples } from '../examples.ts';
import { keyOfCode } from '../key/songKey.ts';
import { valueToMidi } from '../pianoroll/pitch.ts';
import { ownCode, questCode, sets, applySolution, isQuestCode } from '../quests/quests.ts';
import { applyPlan } from '../sounds/insert.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { readCode, time } from './read.ts';
import { finish, stepsFor, type Action, type Step } from './steps.ts';

await core.evalScope(core, mini, tonal);

const steps = (code: string) => stepsFor(readCode(code)!, { key: keyOfCode(code)?.key ?? { root: 0, mode: 'minor' } });
const ids = (code: string) => steps(code).map((s) => s.id);
const step = (code: string, id: string): Step => {
  const s = steps(code).find((x) => x.id === id);
  assert.ok(s, `${id} is not among ${ids(code)}`);
  return s;
};
const edits = (s: Step) => s.actions.filter((a): a is Extract<Action, { kind: 'edit' }> => a.kind === 'edit');

/** The events of a whole program, run the way the editor does. */
async function play(code: string, from: number, to: number): Promise<any[]> {
  let error: unknown;
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  return pattern.queryArc(from, to).filter((h: any) => h.hasOnset());
}

const [questSong, aliveSong] = sets.map(({ last }) => applySolution(questCode(last), last));
const OWN = `setcpm(120/4)
drums: s("bd*4, ~ sn ~ sn")
bass: note("<d2 d2 f2 g2>").s("sawtooth").lpf(400)
chords: chord("<Dm Dm F G>").voicing().s("triangle")
lead: n("0 3 2 ~").scale("D4:minor").s("square")
`;

test('a loop is filled up part by part', () => {
  assert.deepEqual(ids(''), ['begin']);
  assert.deepEqual(ids('// only a note\nsetcpm(120/4)'), ['begin']);
  assert.equal(ids('s("bd*4, hh*8")')[0], 'chords');
  assert.equal(ids('$: note("c2*4").s("sawtooth")')[0], 'beat');
  assert.equal(ids('drums: s("bd*4")\nchords: chord("<Am F>").voicing()')[0], 'bass');
  assert.equal(ids('drums: s("bd*4")\nbass: note("a1")\nchords: chord("Am").voicing()')[0], 'melody');
  assert.ok(!ids(OWN).some((id) => ['beat', 'bass', 'chords', 'melody'].includes(id)));
  // Muted parts are commented out, so they don't count.
  assert.equal(ids(OWN.replace('lead:', '_lead:'))[0], 'melody');
});

test('one part alone is not asked for sections', () => assert.ok(!ids('s("bd*4")').includes('arrange')));

test('half-typed code gives no reading instead of a wrong one', () => {
  assert.equal(readCode('drums: s("bd*4").gain('), null);
});

test('the bass it offers plays the root of each of your chords', async () => {
  const code = 'drums: s("bd*4")\nchords: chord("<Am F C G>").voicing()\n';
  const [edit] = edits(step(code, 'bass'));
  const out = applyPlan(code, edit.plan);
  assert.match(out, /^bass: note\("<a1 f1 c2 g1>"\)/m);
  assert.equal(out.slice(edit.plan.select.from, edit.plan.select.to), 'a1');
  assert.ok(!ids(out).includes('bass'));
  const names = (await play(out, 0, 4)).filter((h) => h.value.cutoff === 500).map((h) => valueToMidi(h.value)! % 12);
  assert.deepEqual([...new Set(names)], [9, 5, 0, 7]);
});

test('untouched starters and quest answers are told apart from your own code', () => {
  for (const s of starters) assert.match(step(starterCode(s), 'yours').see, /what the starter wrote/, s.name);
  for (const s of starters) assert.equal(ids(starterCode(s))[0], 'yours', s.name);
  const s = step(questSong, 'yours');
  assert.match(s.see, /^Drums, bass, chords and melody still play exactly what the quests wrote\.$/);
  assert.ok(!ids(OWN).includes('yours'));
  // Turning knobs is not writing notes.
  assert.ok(ids(questSong.replace('.lpf(1800)', '.lpf(900).room(.4)').replace('.decay(.2)', '')).includes('yours'));
  // New chords alone leave most of it stock; with a new beat too it is a song of its own.
  const chords = questSong.replace('<Cm Ab Eb Bb>', '<Cm Fm Ab G>');
  assert.match(step(chords, 'yours').see, /^Drums, bass and melody still play/);
  assert.ok(!ids(chords.replace('bd*4', 'bd ~ bd [~ bd]')).includes('yours'));
});

test('a captured melody next to the old one: offers to mute the old one', async () => {
  const code = `${ownCode(questSong)}\njam: n("0 2 4 7").scale("C4:minor:pentatonic").s("triangle")\n`;
  assert.equal(ids(code)[0], 'two-leads');
  const out = applyPlan(code, edits(step(code, 'two-leads'))[0].plan);
  assert.match(out, /^_melody: n\(/m);
  assert.ok(!ids(out).includes('two-leads'));
  assert.ok(!(await play(out, 0, 8)).some((h) => h.value.s === 'square'));
});

test('the finished quest song: make it yours, then longer', () => {
  const code = ownCode(questSong);
  assert.ok(isQuestCode(questSong, 0) && !isQuestCode(code, 0));
  assert.doesNotMatch(code, /TODO|Quest/);
  assert.deepEqual(ids(code).slice(0, 2), ['yours', 'longer']);
  assert.deepEqual(step(code, 'longer').actions.map((a) => a.kind), ['timeline']);
});

test('the second quest song: melody and answer take turns, so neither is in the way', () => {
  const code = ownCode(aliveSong);
  assert.ok(isQuestCode(aliveSong, sets[1].first) && !isQuestCode(aliveSong, 0) && !isQuestCode(questSong, sets[1].first));
  assert.match(code, /^\/\/ My song · D minor/);
  assert.equal(ids(code)[0], 'yours');
  const mine = code.replace('n("[4 3] [~ 2] 1 0")', 'n("4 ~ 2 1")');
  assert.ok(!ids(mine).includes('two-leads'), String(ids(mine)));
  assert.ok(ids(mine.replace('.mask("<0 1>")', '')).includes('two-leads'));
  // The beat already changes and the filter already moves.
  assert.ok(!ids(code).some((id) => ['variation', 'movement'].includes(id)));
});

test('sections: too short, no quiet start, no ending', () => {
  const masked = (bass: string, lead: string, rest = '') =>
    OWN.replace('.lpf(400)', `.lpf(400)\n  .mask("${bass}")`).replace('.s("square")', `.s("square")\n  .mask("${lead}")`) + rest;
  assert.ok(ids(OWN).includes('arrange'));
  assert.ok(ids(masked('<0!4 1!4>', '<0!4 1!4>')).includes('longer'));
  assert.deepEqual(ids(masked('<0!16 1!32>', '<0!16 1!32>')).filter((i) => ['longer', 'start', 'ending'].includes(i)), ['ending']);
  assert.deepEqual(ids(masked('<1!32 0!16>', '<1!32 0!16>')).filter((i) => ['longer', 'start', 'ending'].includes(i)), ['start']);
  assert.ok(!ids(masked('<0!16 1!16 0!16>', '<0!16 1!16 0!16>')).some((i) => ['arrange', 'longer', 'start', 'ending'].includes(i)));
});

test('variation, contrast and movement are recognised however they are written', () => {
  const has = (id: string, from: string, to: string) => ids(OWN.replace(from, to)).includes(id);
  assert.ok(has('variation', '', ''));
  for (const beat of ['<bd*4 bd*8>, ~ sn ~ sn', 'bd*4, ~ sn ~ sn?', 'bd*4, hh|cp']) assert.ok(!has('variation', 'bd*4, ~ sn ~ sn', beat), beat);
  assert.ok(!has('variation', '~ sn")', '~ sn").every(4, x => x.fast(2))'));
  assert.ok(has('contrast', '', ''));
  assert.ok(!has('contrast', 'n("0 3 2 ~")', 'n("<[0 3 2 ~]!8 [4 5 7 ~]!8>")'));
  assert.ok(!has('contrast', 'n("0 3 2 ~")', 'arrange([8, n("0 3")], [8, n("4 5")])'));
  assert.ok(has('contrast', 'n("0 3 2 ~")', 'n("<0 3 2 4>")'));
  assert.ok(has('movement', '', ''));
  assert.ok(!has('movement', 'lpf(400)', 'lpf(sine.range(200, 900).slow(8))'));
});

test('every one-line change does what it says and settles its step, in every song the app ships', async () => {
  // Drawing calls need a canvas.
  const songs = [...examples.map((e) => e.code).filter((c) => !c.includes('pianoroll')), ...starters.map((s) => starterCode(s)), ownCode(questSong), ownCode(aliveSong), OWN];
  let tried = 0;
  for (const code of songs) {
    for (const s of steps(code)) {
      for (const edit of edits(s)) {
        const out = applyPlan(code, edit.plan);
        const what = `${s.id}: ${edit.label}\n${out}`;
        assert.ok(readCode(out), what);
        assert.ok(!ids(out).includes(s.id), what);
        assert.ok((await play(out, 0, 16)).length > 0, what);
        // It does something, and doesn't touch the first bars it isn't meant for.
        if (s.id === 'variation') {
          const shape = async (c: string, bar: number) => JSON.stringify((await play(c, bar, bar + 1)).map((h) => [+h.whole.begin, h.value]).sort());
          assert.equal(await shape(out, 4), await shape(code, 4), what);
          assert.notEqual(await shape(out, 7), await shape(code, 7), what);
        }
        if (s.id === 'contrast') {
          const top = async (c: string, bar: number) => Math.max(...(await play(c, bar, bar + 8)).map((h) => valueToMidi(h.value) ?? 0));
          assert.equal(await top(out, 0), await top(code, 0), what);
          assert.ok((await top(out, 8)) > (await top(code, 8)), what);
        }
        tried++;
      }
    }
  }
  assert.ok(tried > 20, String(tried));
});

test('the last card sums the song up', () => {
  const r = readCode(OWN.replace('.lpf(400)', '.lpf(400)\n  .mask("<0!16 1!32>")'))!;
  assert.equal(finish(r).see, '4 parts, 2 sections, 1:36 before it repeats.');
  assert.equal(time(59.7), '1:00');
});

test('parts kept in variables are found, whatever plays them', () => {
  const made = 'const prog = "<Am F>"\nconst beat = s("bd*4, ~ sd")\nconst low = chord(prog).rootNotes(2).note().s("sawtooth")\nconst verse = stack(beat, low)\nconst chorus = stack(verse, chord(prog).voicing().s("triangle"))\n';
  const roles = (code: string) => readCode(code)!.parts.map((p) => p.role).sort();
  assert.deepEqual(roles(`${made}arrange([16, verse], [16, chorus])`), ['bass', 'chords', 'drums']);
  assert.deepEqual(roles('const beat = s("bd*4")\nconst low = note("c2*4").s("sawtooth")\nstack(beat, low)'), ['bass', 'drums']);
  assert.match(step('$: s("bd*4")\n$: s("bd sd")', 'chords').see, /drums \(2\)/);
});

test('a change to a part in a variable is heard', async () => {
  const code = 'const beat = s("bd*4")\nconst low = note("c2*4").s("sawtooth")\narrange([4, beat], [4, stack(beat, low)])';
  const [fill] = edits(step(code, 'variation'));
  const before = (await play(code, 3, 4)).length;
  assert.equal((await play(applyPlan(code, fill.plan), 3, 4)).length, before * 2);
});
