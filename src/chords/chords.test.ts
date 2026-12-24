import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { MODES, keyName, keyOfCode, mod12, tonic, type Key, type Mode, unmovedCall } from '../key/songKey.ts';
import { valueToMidi } from '../pianoroll/pitch.ts';
import { applyPlan } from '../sounds/insert.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { RHYTHMS, bassBody, bassNote, chordBody, findChords, planMove, planNewChords, planSwapChords, songChords, tempoOf, type Choice } from './insert.ts';
import { PROGRESSIONS, chordAt, chordLabel, describeChord, feelOf, moveChord, palette, readLoop, resizeChord, sharedNotes, writeIndexes, type Size } from './theory.ts';

// The sound functions only set a field here; the real ones need a browser.
await core.evalScope(core, mini, tonal);

const A_MINOR: Key = { root: 9, mode: 'minor' };
const C_MAJOR: Key = { root: 0, mode: 'major' };
const KEYS = (Object.keys(MODES) as Mode[]).flatMap((mode) => Array.from({ length: 12 }, (_, root): Key => ({ root, mode })));
const SIZES: Size[] = [3, 4, 5];
const names = (key: Key, size: Size) => palette(key, size).map((c) => c.symbol);

async function events(code: string, cycles = 4) {
  const { pattern } = await core.evaluate(code, transpiler);
  return pattern
    .queryArc(0, cycles)
    .filter((h: any) => h.hasOnset())
    .map((h: any) => ({ at: +h.whole.begin, midi: valueToMidi(h.value)! }));
}
const classes = (evs: { midi: number }[]) => [...new Set(evs.map((e) => mod12(e.midi)))].sort((a, b) => a - b);
const choice = (over: Partial<Choice> = {}): Choice => ({
  key: A_MINOR, chords: ['Am', 'F', 'C', 'G'], bars: 1, rhythm: 'held', sound: 'triangle', as: 'names', bass: false, ...over,
});

test('the chords of a key', () => {
  assert.deepEqual(names(C_MAJOR, 3), ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bo', 'Fm']);
  assert.deepEqual(names(A_MINOR, 3), ['Am', 'Bo', 'C', 'Dm', 'Em', 'F', 'G', 'E']);
  assert.deepEqual(names(C_MAJOR, 4), ['C^7', 'Dm7', 'Em7', 'F^7', 'G7', 'Am7', 'Bm7b5', 'Fm7']);
  assert.deepEqual(names(C_MAJOR, 5), ['C^9', 'Dm9', 'Em7', 'F^9', 'G9', 'Am9', 'Bm7b5', 'Fm9']);
  assert.deepEqual(names({ root: 2, mode: 'dorian' }, 3), ['Dm', 'Em', 'F', 'G', 'Am', 'Bo', 'C', 'A']);
});

test('indexes are every other item of the scale array', () => {
  assert.deepEqual(chordAt(5, 4, A_MINOR).indexes, [5, 7, 9, 11]);
  assert.equal(writeIndexes('F', A_MINOR), '[5,7,9]');
  assert.equal(writeIndexes('E', A_MINOR), '[4,6#,8]');
  assert.equal(writeIndexes('Fm', C_MAJOR), '[3,5b,7]');
});

test('in every key, Strudel plays exactly the notes the panel shows', async () => {
  for (const key of KEYS) {
    for (const size of SIZES) {
      for (const chord of palette(key, size)) {
        const want = [...new Set(chord.notes)].sort((a, b) => a - b);
        const byName = classes(await events(`chord("${chord.symbol}").voicing()`, 1));
        // Voicings of big chords may leave out the fifth, but never add a note.
        assert.ok(byName.every((n) => want.includes(n)), `${chord.symbol} in ${keyName(key)}: extra notes`);
        assert.ok(byName.length >= Math.min(want.length, 3), `${chord.symbol}: too few notes`);
        const loop = writeIndexes(chord.symbol, key);
        assert.ok(loop, `${chord.symbol} in ${keyName(key)}`);
        assert.deepEqual(classes(await events(`n("${loop}").scale("${tonic(key)}3:${key.mode}")`, 1)), want, `${chord.symbol} by index`);
      }
    }
  }
});

test('feelings follow from shared notes and the note under home', () => {
  const feels = (key: Key) => palette(key, 3).map((c) => feelOf(c, key)).join(' ');
  assert.equal(feels(C_MAJOR), 'home away close away pull close pull away');
  assert.equal(feels(A_MINOR), 'home away close away away close away pull');
  assert.deepEqual(sharedNotes(describeChord('F', A_MINOR)!, describeChord('Am', A_MINOR)!), [9, 0]);
});

test('every progression and rhythm writes code that plays, at every speed', async () => {
  for (const mode of Object.keys(MODES) as Mode[]) {
    const key: Key = { root: 7, mode };
    for (const p of PROGRESSIONS[mode]) {
      const chords = p.degrees.map((d) => palette(key, 4)[d].symbol);
      for (const as of ['names', 'indexes'] as const) {
        for (const rhythm of RHYTHMS) {
          for (const bars of [0.5, 1, 2] as const) {
            const body = chordBody(choice({ key, chords, as, bars, rhythm: rhythm.id })).split('\n')[0];
            const evs = await events(body, 4 * bars);
            chords.forEach((c, i) => {
              const during = evs.filter((e) => e.at >= i * bars - 1e-6 && e.at < (i + 1) * bars - 1e-6);
              assert.ok(during.length, `${body}: nothing during ${c}`);
              const allowed = describeChord(c, key)!.notes;
              assert.ok(during.every((e) => allowed.includes(mod12(e.midi))), `${body}: wrong notes during ${c}`);
            });
          }
        }
      }
    }
  }
});

test('bass notes are the roots, low down', async () => {
  assert.deepEqual(['Am', 'F', 'C', 'G', 'E7'].map((c) => bassNote(c, A_MINOR)), ['a1', 'f1', 'c2', 'g1', 'e2']);
  const evs = await events(bassBody(choice()).split('\n')[0]);
  assert.deepEqual([0, 1, 2, 3].map((c) => mod12(evs.find((e) => Math.floor(e.at) === c)!.midi)), [9, 5, 0, 7]);
});

test('reads simple chord loops and leaves fancy ones alone', () => {
  assert.deepEqual(readLoop('<Am F C!2>/2'), { chords: ['Am', 'F', 'C', 'C'], bars: 2 });
  assert.deepEqual(readLoop('<Dm9 G9 C^7 A7>'), { chords: ['Dm9', 'G9', 'C^7', 'A7'], bars: 1 });
  assert.deepEqual(readLoop('Am'), { chords: ['Am'], bars: 1 });
  for (const no of ['<Am [F G]>', '<Am F>*4', 'Am F', '<Am@3 F>', '<Am ~>']) assert.equal(readLoop(no), null, no);
});

test('chord size changes keep the chord', () => {
  assert.equal(resizeChord('Am', 5, A_MINOR), 'Am9');
  assert.equal(resizeChord('E', 4, A_MINOR), 'E7');
  assert.equal(resizeChord('Em7', 3, A_MINOR), 'Em');
  assert.equal(resizeChord('Bb', 4, A_MINOR), 'Bb');
});

test('finds the key in code', () => {
  assert.deepEqual(keyOfCode('n("0 2").scale("D4:minor:pentatonic")'), { key: { root: 2, mode: 'minor' }, guessed: false });
  assert.deepEqual(keyOfCode('chord("<C G Am F>").voicing()'), { key: C_MAJOR, guessed: true });
  assert.deepEqual(keyOfCode('chord("<Am F C G>").voicing()\nnote("<a1 f1 c2 g1>")'), { key: A_MINOR, guessed: true });
  assert.equal(keyOfCode('s("bd sd") // .scale("C:major")'), null);
});

test('adds a layer that names itself and explains itself', async () => {
  const code = 'setcpm(120/4)\n\n$: s("bd*4")\n';
  const c = choice({ bass: true });
  const plan = planNewChords(code, c);
  const out = applyPlan(code, plan);
  assert.equal(out.slice(plan.select.from, plan.select.to), '<Am F C G>');
  assert.match(out, /\/\/ A minor is the array \[A, B, C, D, E, F, G\]/);
  assert.match(out, /^chords: chord\("<Am F C G>"\)\.voicing\(\)/m);
  assert.match(out, /^bass: note\("<a1 f1 c2 g1>"\)/m);
  assert.deepEqual(songChords(out, 0), { chords: ['Am', 'F', 'C', 'G'], bars: 1 });
  assert.match(applyPlan('s("bd*4")', planNewChords('s("bd*4")', c)), /^\$: s\("bd\*4"\)/);
});

test('swaps the chords of the part that is there, and the bass with them', () => {
  const code = 'bass: note("<a1 a1>").struct("x x")\nchords: chord("<Am9 Dm9>").voicing().s("piano")\n';
  const plan = planSwapChords(code, 0, choice({ bass: true }))!;
  const out = applyPlan(code, plan);
  assert.equal(out, 'bass: note("<a1 f1 c2 g1>").struct("x x")\nchords: chord("<Am F C G>").voicing().s("piano")\n');
  assert.equal(out.slice(plan.select.from, plan.select.to), '<Am F C G>');
  assert.equal(plan.replaces.length, 2);
  assert.equal(planSwapChords('$: s("bd")', 0, choice()), null);
});

test('swaps chords written as indexes, keeping them indexes', () => {
  const code = 'chords: n("<[0,2,4] [3,5,7]>").scale("C3:minor").s("piano")';
  const out = applyPlan(code, planSwapChords(code, 0, choice())!);
  assert.equal(out, 'chords: n("<[0,2,4] [5,7,9] [2,4,6] [6,8,10]>").scale("A3:minor").s("piano")');
});

test('moving a chord keeps its job', () => {
  assert.equal(moveChord('F^7', A_MINOR, { root: 0, mode: 'minor' }), 'Ab^7');
  assert.equal(moveChord('F', A_MINOR, { root: 9, mode: 'major' }), 'F#m');
  assert.equal(moveChord('E7', A_MINOR, { root: 0, mode: 'minor' }), 'G7');
});

test('moving a song keeps its rhythm and its indexes', async () => {
  const code = [
    '// House starter · 124 BPM · A minor',
    'bass: note("<a1 a1 f1 g1>").struct("[~ x]*4")',
    'chords: chord("<Am9 Am9 F^7 G7>").voicing()',
    'lead: n("<[0 ~ 2 4]>").scale("A4:minor:pentatonic").s("square")',
  ].join('\n');
  const out = applyPlan(code, planMove(code, 0, A_MINOR, { root: 0, mode: 'minor' })!);
  assert.equal(
    out,
    [
      '// House starter · 124 BPM · C minor',
      'bass: note("<c2 c2 ab1 bb1>").struct("[~ x]*4")',
      'chords: chord("<Cm9 Cm9 Ab^7 Bb7>").voicing()',
      'lead: n("<[0 ~ 2 4]>").scale("C5:minor:pentatonic").s("square")',
    ].join('\n'),
  );
  const major = applyPlan(code, planMove(code, 0, A_MINOR, C_MAJOR)!);
  assert.match(major, /scale\("C5:major:pentatonic"\)/);
  assert.match(major, /chord\("<C\^9 C\^9 Am7 Bm7b5>"\)/);
});

test('every starter can move to every key and back unchanged', () => {
  for (const s of starters) {
    const code = starterCode(s);
    const from = keyOfCode(code)!.key;
    assert.equal(keyName(from), s.key, s.name);
    for (let root = 0; root < 12; root++) {
      const to: Key = { root, mode: from.mode };
      if (root === from.root) continue;
      const there = applyPlan(code, planMove(code, 0, from, to)!);
      assert.equal(keyName(keyOfCode(there)!.key), keyName(to));
      assert.equal(applyPlan(there, planMove(there, 0, to, from)!), code, `${s.name} via ${keyName(to)}`);
    }
  }
});

test('reads the tempo', () => {
  assert.equal(tempoOf('setcpm(120/4)'), 0.5);
  assert.equal(tempoOf('setcps(.6)'), 0.6);
  assert.equal(tempoOf('s("bd")'), null);
  assert.ok(findChords('chord("Am").voicing()', 0));
});

test('moving a song leaves variables alone and says which pitches stay', () => {
  const code = 'const a = "c2"\nbass: note(`<${a} e2>`)\nlead: note("<a3 c4>")';
  const out = applyPlan(code, planMove(code, 0, A_MINOR, { root: 0, mode: 'minor' })!);
  assert.equal(out, code.replace('<a3 c4>', '<c4 eb4>'));
  assert.match(unmovedCall(code)!, /^note\(`<\$\{a\}/);
  assert.equal(unmovedCall('x: note(riff).s("saw")'), 'note(riff…)');
  assert.equal(unmovedCall('x: note("<36 48>")'), 'note("<36 48>")');
  assert.equal(unmovedCall('// note(riff)\nx: note("c3*16 e3!12").add(note("12")).scale("A4:minor")'), null);
});

test('comments move with the song, also where a sentence wraps', () => {
  const song = `chords: chord("<Am F C G>").voicing()
// Am, F, C, G: the most reused chord loop in pop.
// Try: reorder them to "<F G Am C>" and change the
// bass to "<f1 g1 a1 c2>" to match. The hook is in A
// minor pentatonic.
`;
  const there = applyPlan(song, planMove(song, 0, A_MINOR, { root: 0, mode: 'minor' })!);
  const flat = there.replace(/\n\/\/ /g, ' ');
  assert.match(flat, /reorder them to "<Ab Bb Cm Eb>" and change the bass to "<ab1 bb1 c2 eb2>"/);
  assert.match(flat, /Cm, Ab, Eb, Bb: the most reused/);
  assert.match(flat, /The hook is in C minor pentatonic/);
  const lofi = 'chords: chord("<Dm9 G9>").voicing()\n// Try: swap Dm9 for Dm7\n';
  const moved = applyPlan(lofi, planMove(lofi, 0, { root: 2, mode: 'minor' }, { root: 4, mode: 'minor' })!);
  assert.match(moved, /swap Em9 for Em7/);
});

test('ordinary words in comments are not taken for chords', () => {
  const words = '// A bass. Add "bd sd" or 808s; A minor third is 3 steps. Go to A, B or C. Do it. Am7 is home.\n';
  const code = `${words}chords: chord("<Am F>").voicing() // Try F^7\n`;
  const out = applyPlan(code, planMove(code, 0, A_MINOR, { root: 0, mode: 'minor' })!);
  assert.equal(out, code.replace('Am7 is', 'Cm7 is').replace('<Am F>', '<Cm Ab>').replace('F^7', 'Ab^7'));
  assert.equal(planMove(`// in A minor\n$: s("bd")`, 0, A_MINOR, C_MAJOR), null);
});

test('diminished chords are not shown as the word "Do"', () => {
  assert.equal(chordLabel('Do'), 'D dim');
  assert.equal(chordLabel('F#o7'), 'F# dim7');
  for (const same of ['Dm7b5', 'C', 'Am9', 'G7b9']) assert.equal(chordLabel(same), same);
});
