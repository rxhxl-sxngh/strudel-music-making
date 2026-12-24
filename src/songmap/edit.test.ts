import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { songTitle } from '../shelf/shelf.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { applyChanges, applyForm, canLayOut, cellOf, hasCells, newLength, resizeSection, toggleCell } from './edit.ts';
import { forms } from './forms.ts';
import { isOnAt, laneOfHap, readSong } from './model.ts';
import { rescueArrangement, switchedOff } from './oldArrange.ts';
import { roleOf } from './roles.ts';

await core.evalScope(core, mini, tonal);

/** Which parts Strudel plays in which bars, as one string of 1s and 0s per part. `rests`: a part may skip a bar by itself. */
async function heard(code: string, rests = false): Promise<string[]> {
  let error: unknown;
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
  const pattern = await repl.evaluate(code, false);
  if (error) throw error;
  const song = readSong(code)!;
  const rows = song.lanes.map(() => Array(song.bars).fill('0'));
  for (const h of pattern.queryArc(0, song.bars)) if (h.hasOnset()) rows[laneOfHap(song.lanes, h)][Math.floor(h.whole.begin.valueOf())] = '1';
  // And what the timeline shows is what is heard.
  song.lanes.forEach((l, i) =>
    rows[i].forEach((r, b) => (r === '0' && rests) || assert.equal(r === '1', isOnAt(l, b), `${l.name} in bar ${b + 1}\n${code}`)),
  );
  return rows.map((r) => r.join(''));
}

const toggle = (code: string, lane: number, section: number) => applyChanges(code, toggleCell(code, readSong(code)!, lane, section));
const resize = (code: string, section: number, bars: number) => applyChanges(code, resizeSection(code, readSong(code)!, section, bars));
const form = (id: string) => forms.find((f) => f.id === id)!;
const sections = (code: string) => readSong(code)!.sections.map((s) => `${s.name} ${s.to - s.from}`).join(', ');

const SONG = '// song: Intro 2, Drop 4\n\ndrums: s("bd*4")\n  .mask("<0!2 1!4>")\nbass: note("c2*2") // low\n';

test('a cell switches one part in one section, and back to the code as it was', async () => {
  const less = toggle(SONG, 1, 0);
  assert.equal(less, SONG.replace('// low', '// low\n  .mask("<0!2 1!4>")'));
  assert.deepEqual(await heard(less), ['001111', '001111']);
  assert.equal(toggle(less, 1, 0), SONG);
  const never = toggle(SONG, 0, 1);
  assert.deepEqual(await heard(never), ['000000', '111111']);
  assert.equal(toggle(never, 0, 1), SONG);
});

test('switching everything on keeps the sections', () => {
  const all = toggle(SONG, 0, 0);
  assert.doesNotMatch(all, /mask/);
  assert.equal(sections(all), 'Intro 2, Drop 4');
  assert.equal(toggle(all, 0, 0), SONG);
});

test('sections without names get a song line, so they stay put while cells change', () => {
  const code = 'drums: s("bd*4").mask("<0!2 1!4>")\nbass: note("c2")\n';
  assert.equal(toggle(code, 0, 0), '// song: A 2, B 4\n\ndrums: s("bd*4")\nbass: note("c2")\n');
});

test('a mask is written where the part ends, however the code is laid out', async () => {
  const line = '// song: A 2, B 2\n';
  for (const [code, lane, want] of [
    [`${line}stack(\n  s("bd*4"),\n  s("hh*8"), // hats\n)`, 1, `${line}stack(\n  s("bd*4"),\n  s("hh*8")\n    .mask("<0!2 1!2>"), // hats\n)`],
    [`${line}\n$: s("bd*4");\n$: s("hh*8");`, 0, `${line}\n$: s("bd*4")\n  .mask("<0!2 1!2>");\n$: s("hh*8");`],
    [`const riff = note("c3 e3")\n${line}\n$: riff\n$: s("hh")`, 0, `const riff = note("c3 e3")\n${line}\n$: riff\n  .mask("<0!2 1!2>")\n$: s("hh")`],
    [`${line}\na: s("bd").mask("<1!2 0!2>").gain(.5)\nb: s("hh")`, 0, `${line}\na: s("bd").mask("<0!4>").gain(.5)\nb: s("hh")`],
  ] as [string, number, string][]) {
    const out = toggle(code, lane, 0);
    assert.equal(out, want);
    if (!code.includes('riff')) await heard(out);
    assert.equal(toggle(out, lane, 0), code);
  }
});

test('a cell that other code keeps silent is not for switching', () => {
  const song = readSong('// song: A 2, B 2\n\na: s("bd").gain("<0!2 1!2>")\n_b: s("hh")\nc: s("cp")')!;
  assert.deepEqual(song.lanes.map((l) => song.sections.map((s) => cellOf(l, s))), [
    [{ on: 'none', editable: false }, { on: 'all', editable: true }],
    [{ on: 'none', editable: false }, { on: 'none', editable: false }],
    [{ on: 'all', editable: true }, { on: 'all', editable: true }],
  ]);
  assert.equal(song.flexible, false);
  assert.equal(newLength(song, 0, 2), null);
});

test('a longer or shorter section moves the ones after it along', async () => {
  assert.deepEqual(await heard(resize(SONG, 0, 4)), ['00001111', '11111111']);
  assert.deepEqual(await heard(resize(SONG, 1, 2)), ['0011', '1111']);
  assert.equal(resize(resize(SONG, 1, 8), 1, 4), SONG);
  const song = readSong(SONG)!;
  assert.deepEqual([newLength(song, 0, 0.5), newLength(song, 1, 2)], [1, 8]);
  assert.equal(newLength(readSong('// song: A 1, B 64\n\na: s("bd")')!, 0, 0.5), null);
  assert.equal(newLength(readSong('// song: A 1, B 64\n\na: s("bd")')!, 1, 2), null);
});

test('every form lays every starter out the way it says, also a second time', async () => {
  for (const s of starters) {
    let code = starterCode(s);
    for (const f of forms) {
      code = applyChanges(code, applyForm(code, f)!);
      assert.equal(sections(code), f.sections.map((x) => `${x.name} ${x.bars}`).join(', '));
      const rows = await heard(code, true);
      const at = f.sections.findIndex((x) => x.roles.length === 5);
      const bar = f.sections.slice(0, at).reduce((a, x) => a + x.bars, 0);
      assert.ok(rows.every((r) => r[bar] === '1'), `${s.name}, ${f.name}`);
      assert.ok(rows.some((r) => r[0] === '0'));
    }
  }
});

test('forms are for loops of several parts, and songs made of masks', () => {
  const can = (code: string) => canLayOut(readSong(code)!);
  assert.ok(can('a: s("bd")\nb: s("hh")') && can(SONG) && can('stack(s("bd"), s("hh"))'));
  assert.ok(!can('a: s("bd")') && !can('s("bd*4, hh*8")') && !can('a: s("bd")\nb: arrange([2, s("hh")], [2, s("cp")])'));
  assert.ok(!hasCells(readSong('a: s("<bd sd>")\nb: s("hh")')!));
});

test('roles come from the name, or else from the code', () => {
  const roles = [['hats', ''], ['jam2', 'n("0")'], [undefined, 's("hh*8")'], [undefined, 's("bd*4, hh*8")'], [undefined, 'note("c2*4")'], ['thing', 'chord("<Cm7>").voicing()']] as const;
  assert.deepEqual(roles.map(([name, text]) => roleOf(name, text)), ['perc', 'lead', 'perc', 'drums', 'bass', 'chords']);
});

// ---- arrangements from before, kept in the browser

const old = (over: object = {}) =>
  JSON.stringify({
    enabled: true,
    templateId: 'beat',
    sections: [{ name: 'Intro', bars: 2 }, { name: 'A', bars: 4 }],
    cells: { drums: [false, true], bass: [true, false] },
    edited: { drums: true },
    ...over,
  });
const LOOP = '// tune\ndrums: s("bd*4")\nbass: note("c2*2")\n';

test('an old arrangement that was on is written into its song', async () => {
  const { code, keep } = rescueArrangement(old(), LOOP, [])!;
  assert.equal(keep, LOOP);
  assert.equal(sections(code!), 'Intro 2, A 4');
  assert.deepEqual(await heard(code!), ['001111', '110000']);
  assert.equal(songTitle(code!), 'tune');
});

test('one that was off, or belongs to a song that is set aside, leaves the editor alone', async () => {
  const off = rescueArrangement(old({ enabled: false }), LOOP, [])!;
  assert.equal(off.code, null);
  assert.deepEqual(await heard(off.keep!), ['001111', '110000']);
  const elsewhere = rescueArrangement(old(), '$: s("hh")', ['$: s("cp")', LOOP])!;
  assert.equal(elsewhere.code, null);
  assert.deepEqual(await heard(elsewhere.keep!), ['001111', '110000']);
});

test('nameless parts are found by their sounds', async () => {
  const cells = { 'bd hh': [true, false], sawtooth: [false, true], 'bd hh 2': [false, true] };
  const { code } = rescueArrangement(old({ cells, edited: {} }), '$: s("bd*4, hh*8")\n$: note("c2").s("sawtooth")\n$: s("hh bd")', [])!;
  assert.deepEqual(await heard(code!), ['110000', '001111', '001111']);
});

test('nothing is rescued when there is nothing, and nothing is thrown away when no song fits', () => {
  for (const stored of [null, '', '{', '{"sections":[]}', '{"sections":[{"name":"A"}],"enabled":true}']) assert.equal(rescueArrangement(stored, LOOP, []), null);
  const untouched = old({ enabled: false, edited: {}, sections: form('beat').sections });
  assert.equal(rescueArrangement(untouched, LOOP, []), null);
  assert.equal(rescueArrangement(old(), 'pad: s("pad")', []), null);
});

test('one that was on played together with the masks in the code', async () => {
  const masked = LOOP.replace('"bd*4")', '"bd*4")\n  .mask("<1!3 0>")');
  assert.notEqual(masked, LOOP);
  assert.deepEqual(await heard(rescueArrangement(old(), masked, [])!.code!), ['001011', '110000']);
});

test('one that is in the code already needs no rescue', () => {
  const { code } = rescueArrangement(old(), LOOP, [])!;
  for (const enabled of [true, false]) assert.deepEqual(rescueArrangement(old({ enabled }), code!, []), { code: null, keep: null });
});

test('one that fits no song yet can no longer change the editor later on', () => {
  const later = switchedOff(old());
  assert.equal(rescueArrangement(later, LOOP, [])!.code, null);
  assert.ok(rescueArrangement(later, LOOP, [])!.keep);
  assert.equal(switchedOff('{'), null);
});

test('parts that share a line keep it, with their masks next to them', async () => {
  const code = 'const drums = s("bd*4")\nconst bass = note("c2*2")\nstack(drums, bass)\n';
  const laid = applyChanges(code, applyForm(code, form('beat'))!);
  assert.match(laid, /\nstack\(drums\.mask\("[^"]+"\), bass(?:\.mask\("[^"]+"\))?\)\n/);
  const rows = await heard(laid);
  assert.ok(rows.every((r) => r.includes('1')) && rows.some((r) => r.includes('0')));
});
