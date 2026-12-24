import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { planMove } from '../chords/insert.ts';
import { keyOfCode } from '../key/songKey.ts';
import { questCode, quests } from '../quests/quests.ts';
import { applyPlan } from '../sounds/insert.ts';
import { applyChanges, applyForm } from '../songmap/edit.ts';
import { forms } from '../songmap/forms.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { cardFor } from './cards.ts';
import { layerHelp, layerSpots } from './layerHelp.ts';

await core.evalScope(core, mini, tonal);

const labels = (code: string) => layerSpots(code).map((s) => code.slice(s.from, s.to));
const helpFor = (code: string, label: string) => layerHelp(code, layerSpots(code).find((s) => code.slice(s.from, s.to) === `${label}:`)!.layer!)!;

async function events(code: string) {
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => assert.fail(`${e}\n${code}`) });
  const pattern = await repl.evaluate(code, false);
  const haps = pattern.queryArc(0, 4).filter((h: any) => h.hasOnset());
  return JSON.stringify(haps.map((h: any) => [+h.whole.begin, +h.duration, h.value]).sort());
}

test('every labelled layer gets a mark, and nothing else does', () => {
  assert.deepEqual(labels('setcpm(30)\n$: s("bd")\n\n  bass: note("c2")\n_lead: n("0")'), ['$:', 'bass:', '_lead:']);
  assert.deepEqual(labels('$: stack(s("bd"), s("hh"))'), []);
  assert.deepEqual(labels('s("bd")'), []);
  assert.deepEqual(labels(''), []);
});

for (const s of starters) {
  for (const l of s.layers) {
    test(`${s.name} / ${l.label}: remarks fit the code, and every try is heard and can be taken back`, async () => {
      const code = starterCode(s);
      const help = helpFor(code, l.label);
      assert.ok(help.notes.length && help.used.length);
      assert.equal(help.notes.length, l.notes.length);
      assert.equal(help.tries.length, l.tries.length);
      const before = await events(code);
      for (const [i, t] of help.tries.entries()) {
        assert.equal(t.done, false, t.say);
        if (t.from) assert.equal(l.code.split(t.from).length, 2, `${t.from} is there once`);
        const out = applyPlan(code, t.plan);
        assert.notEqual(await events(out), before, t.say);
        const again = helpFor(out, l.label).tries[i];
        assert.equal(again.say, t.say);
        assert.ok(again.done, t.say);
        assert.equal(applyPlan(out, again.plan), code, t.say);
      }
    });
  }

  test(`${s.name}: help holds after a move to another key`, () => {
    const code = starterCode(s);
    const from = keyOfCode(code)!.key;
    const moved = applyPlan(code, planMove(code, 0, from, { root: (from.root + 3) % 12, mode: 'minor' })!);
    assert.notEqual(moved, code);
    for (const l of s.layers) {
      const help = helpFor(moved, l.label);
      assert.deepEqual([help.notes.length, help.tries.length], [l.notes.length, l.tries.length], l.label);
    }
  });
}

test('a remark goes when the code it is about goes', () => {
  const code = starterCode(starters.find((s) => s.id === 'house')!).replace('[~ x]*4', 'x*4');
  assert.deepEqual(helpFor(code, 'bass').notes, []);
  assert.match(helpFor(code, 'bass').about, /lowest/);
});

test('an added call goes before the mask that lays the song out', () => {
  const code = starterCode(starters[0]).replace('.gain(.7)', '.gain(.7)\n  .mask("<0!8 1!8>")');
  const out = applyPlan(code, helpFor(code, 'drums').tries[0].plan);
  assert.match(out, /\.swing\(4\)\n {2}\.mask\("<0!8 1!8>"\)\n/);
});

test('a starter keeps its help once the timeline has laid it out', () => {
  for (const s of starters) {
    const code = starterCode(s);
    const laidOut = applyChanges(code, applyForm(code, forms[0])!);
    for (const { label } of s.layers) {
      const [before, after] = [helpFor(code, label), helpFor(laidOut, label)];
      assert.ok(before.tries.length);
      assert.deepEqual([after.notes, after.tries.length], [before.notes, before.tries.length]);
    }
  }
});

test('a song of your own gets the general part', () => {
  const help = helpFor('beat: s("bd*4, ~ cp")  .gain(.5).swing(4) // s("x").lpf(3)', 'beat');
  assert.deepEqual([help.title, help.notes, help.tries], ['beat', [], []]);
  assert.deepEqual(help.used.map((u) => u.name), ['s', '*', ',', '~', 'gain', 'swing']);
});

test('quests only name things that have a card, and use them in their answer', () => {
  quests.forEach((q, i) => {
    const answer = Object.values(q.solution).join('\n');
    for (const name of q.cards) {
      assert.ok(cardFor(name), `${q.id}: ${name}`);
      if (/\w/.test(name)) assert.ok(answer.includes(`${name}(`), `${q.id}: ${name}`);
    }
    assert.ok(labels(questCode(i)).length);
  });
});
