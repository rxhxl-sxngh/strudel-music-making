/* Whatever the app itself writes into the code must not be called a mistake afterwards. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RHYTHMS, SOUNDS, planMove, planNewChords, planSwapChords, type Choice } from '../chords/insert.ts';
import { layerHelp, layerSpots } from '../concepts/layerHelp.ts';
import { examples } from '../examples.ts';
import { readCode } from '../guide/read.ts';
import { stepsFor } from '../guide/steps.ts';
import { keyOfCode } from '../key/songKey.ts';
import { applySolution, ownCode, questCode, sets } from '../quests/quests.ts';
import { paramSpec, partsOf, readSound, removeParams } from '../shaper/chain.ts';
import { FEELS, STAGE_PARAMS, change, sourceOf, type StageId } from '../shaper/sound.ts';
import { buildSounds } from '../sounds/catalog.ts';
import { applyChanges, applyForm, hasCells, resizeSection, toggleCell } from '../songmap/edit.ts';
import { forms } from '../songmap/forms.ts';
import { readSong } from '../songmap/model.ts';
import { applyPlan, planSound } from '../sounds/insert.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { registry, told } from './told.ts';

const questSongs = sets.map(({ last }) => ownCode(applySolution(questCode(last), last)));
const songs = [...examples.map((e) => e.code), ...starters.map((s) => starterCode(s)), ...questSongs];
const starts = ['', 's("bd*4")', '$: s("bd*4").bank("RolandTR909")', ...songs];
const keyOf = (code: string) => keyOfCode(code)?.key ?? ({ root: 9, mode: 'minor' } as const);

async function fine(before: string, after: string | null | undefined, what: string) {
  assert.ok(after, what);
  assert.deepEqual((await told(after)).map((m) => m.text), [], `${what}\n--- from\n${before}\n--- to\n${after}`);
}

test('the guide: every one-line change it offers', async () => {
  for (const code of starts) {
    for (const step of stepsFor(readCode(code)!, { key: keyOf(code) })) {
      for (const a of step.actions) if (a.kind === 'edit') await fine(code, applyPlan(code, a.plan), `${step.id}: ${a.label}`);
    }
  }
});

test('layer help: every edit it offers', async () => {
  for (const code of songs) {
    for (const { layer } of layerSpots(code)) {
      for (const t of layerHelp(code, layer!)!.tries) await fine(code, applyPlan(code, t.plan), t.say);
    }
  }
});

test('Chords: new, swapped and moved to another key', async () => {
  const choice: Choice = { key: { root: 9, mode: 'minor' }, chords: ['Am', 'Bo', 'F', 'G'], bars: 1, rhythm: 'held', sound: 'piano', as: 'names', bass: true };
  const choices = [...SOUNDS.map((s) => ({ ...choice, sound: s.id })), ...RHYTHMS.map((r) => ({ ...choice, rhythm: r.id, as: 'indexes' as const, bass: false }))];
  for (const c of choices) await fine(starts[1], applyPlan(starts[1], planNewChords(starts[1], c)), `new ${c.sound} ${c.rhythm}`);
  for (const code of starts) {
    await fine(code, applyPlan(code, planNewChords(code, choice)), 'new chords');
    const swap = planSwapChords(code, 0, choice);
    if (swap) await fine(code, applyPlan(code, swap), 'swapped chords');
    const move = planMove(code, 0, keyOf(code), { root: 3, mode: 'major' });
    if (move) await fine(code, applyPlan(code, move), 'moved');
  }
});

test('Sounds: every kind of sound as a new layer, and in the place of the first one', async () => {
  const all = buildSounds(registry as Parameters<typeof buildSounds>[0], new Set(Object.keys(registry).filter((k) => k.startsWith('roland'))));
  assert.ok(all.length > 20);
  for (const sound of all) for (const code of starts.slice(0, 4)) await fine(code, applyPlan(code, planSound(code, code.length, sound)), sound.name);
});

test('Shape: every word, every slider at both ends, every step removed', async () => {
  const typeOf = (s: string) => (registry as Record<string, { data: { type: string } }>)[s]?.data.type;
  for (const song of songs) {
    for (const { name, start, end } of partsOf(song)) {
      const code = song.slice(start, end);
      const sound = readSound(code, 0);
      if (!sound) continue;
      const source = sourceOf(sound, typeOf);
      const versions = [
        ...FEELS.map((f) => change(code, 0, source, f.apply)),
        ...(Object.keys(STAGE_PARAMS) as StageId[]).map((stage) => removeParams(code, 0, STAGE_PARAMS[stage])),
        ...Object.values(STAGE_PARAMS).flat().flatMap((p) => [paramSpec(p).min, paramSpec(p).max].map((v) => change(code, 0, source, { [p]: v }))),
      ];
      // Many versions in one song, because running a song for each takes half a minute.
      const different = [...new Set(versions)].filter((v) => v !== code);
      for (let i = 0; i < different.length; i += 10) await fine(code, different.slice(i, i + 10).map((v) => `$: ${v}`).join('\n\n'), name);
    }
  }
});

test('Timeline: laid out, shaped, switched, stretched and laid out again', async () => {
  for (const code of songs) {
    const once = applyForm(code, forms[0]);
    if (!once) continue;
    let out = applyChanges(code, once);
    await fine(code, out, 'laid out');
    for (let i = 0; i < partsOf(out).length; i++) out = change(out, partsOf(out)[i].start, 'synth', { room: 0.4, lpf: 900 });
    await fine(code, out, 'laid out, then shaped');
    const song = readSong(out)!;
    assert.ok(hasCells(song), out);
    for (let i = 0; i < song.lanes.length; i++) if (song.lanes[i].end !== null) out = applyChanges(out, toggleCell(out, readSong(out)!, i, 1));
    out = applyChanges(out, resizeSection(out, readSong(out)!, 0, 8));
    await fine(code, out, 'switched and stretched');
    out = applyChanges(out, applyForm(out, forms[1])!);
    await fine(code, out, 'laid out again');
    // One mask a part, or the old sections would still cut into the new ones.
    for (const part of partsOf(out)) assert.ok(out.slice(part.start, part.end).split('.mask("<').length <= 2, `${part.name}\n${out}`);
  }
});

test('Jam: a captured melody', async () => {
  const mini = '<[-4 -1 2 ~] [~ ~ ~ [5,7]]>';
  await fine('', `$: s("bd*4")\n\njam: n("${mini}")\n  .scale("C4:minor:pentatonic")\n  .s("sawtooth").decay(.2).sustain(.4).release(.15).lpf(3000).room(.2)\n`, mini);
});
