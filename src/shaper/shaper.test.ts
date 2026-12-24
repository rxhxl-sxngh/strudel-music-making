import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
// @ts-expect-error plain JavaScript, compared with here so that an update of Strudel can't quietly make the pictures wrong
import { getADSRValues, getParamADSR } from '../../node_modules/superdough/helpers.mjs';
import { examples } from '../examples.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { between } from '../scrub/between.ts';
import { definitionsIn, partAt, partsOf, playable, readSound, removeParams, setParam, type Param } from './chain.ts';
import { FEELS, STAGE_PARAMS, change, currentValue, cutoffAt, fillEnvelope, filterOf, freeOrbit, levelAt, passes, sharedWith, volumeOf } from './sound.ts';

await core.evalScope(core, mini, tonal);

const songs = [...examples.map((e) => e.code), ...starters.map((s) => starterCode(s))];
const read = (code: string) => readSound(code, 0)!;
const values = (code: string) => Object.fromEntries(Object.entries(read(code).settings).map(([k, s]) => [k, s!.value]));
/** What Strudel makes of the first event. */
async function event(code: string) {
  const { pattern } = await core.evaluate(code, transpiler);
  return pattern.queryArc(0, 1)[0].value;
}
const NAMES: Partial<Record<Param, string>> = { lpf: 'cutoff', lpq: 'resonance', hpf: 'hcutoff', hpq: 'hresonance' };

test('reads plain numbers, lists, aliases and the last call wins', () => {
  assert.deepEqual(values('s("sawtooth").lpf(600).cutoff(800).att(.1).rel(-1)'), { lpf: 800, attack: 0.1, release: -1 });
  assert.deepEqual(values('s("sawtooth").lpf("600:8:3").delay(".5:.25:.6").adsr(".1:.2:.3:.4")'), {
    lpf: 600, lpq: 8, lpenv: 3, delay: 0.5, delaytime: 0.25, delayfeedback: 0.6, attack: 0.1, decay: 0.2, sustain: 0.3, release: 0.4,
  });
  assert.deepEqual(values('s("a").ds(".1").delaysync(3/16)'), { decay: 0.1, sustain: 0, delaysync: 3 / 16 });
  assert.deepEqual(values('s("a").room("1:4")'), { room: 1 });
});

test('what it reads is what Strudel plays', async () => {
  for (const code of [
    's("a").lpf("600:8:3").delay(".5:.25:.6").adsr(".1:.2:.3:.4")',
    's("a").ds(".1")', 's("a").ad(".1")', 's("a").ar(".1:.3")', 's("a").ar(".1")', 's("a").distort("2:.5")',
    's("a").sz(3).dfb(.4).dt(.2).lpa(.1).lpd(.2).lps(.3).lpr(.4).lpe(2).hp(200).hpq(3).pan(.2).orbit(3)',
  ]) {
    const heard = await event(code);
    const seen = values(code);
    for (const [param, value] of Object.entries(seen)) assert.equal(heard[NAMES[param as Param] ?? param], value, `${param} in ${code}`);
    assert.equal(Object.keys(heard).length, Object.keys(seen).length + 1, code);
  }
});

test('a pattern of values has a range, and moves as a whole', () => {
  const code = 's("square").lpf(sine.range(500, 2000).slow(4)).gain(".4 .7")';
  const { lpf, gain } = read(code).settings;
  assert.deepEqual([lpf!.min, lpf!.value, lpf!.max], [500, 1000, 2000]);
  assert.deepEqual([gain!.min, gain!.max], [0.4, 0.7]);
  assert.equal(setParam(code, 0, 'lpf', 2000), 's("square").lpf(sine.range(1000, 4000).slow(4)).gain(".4 .7")');
  assert.equal(setParam(code, 0, 'gain', 0.65), 's("square").lpf(sine.range(500, 2000).slow(4)).gain(".5 .8")');
});

test('a value that comes from elsewhere is left alone', () => {
  for (const code of ['s("a").lpf(bright)', 's("a").lpf(sine)', 's("a").lpf("<400:5 800:9>").x()']) {
    const param = code.includes(':') ? 'lpq' : 'lpf';
    assert.equal(read(code).settings[param]!.value, null, code);
    assert.equal(setParam(code, 0, param, 700), code);
  }
});

test('changes numbers in place and keeps how they are written', () => {
  assert.equal(setParam('s("a").lpf("600:8")', 0, 'lpq', 4), 's("a").lpf("600:4")');
  assert.equal(setParam('s("a").decay(.15)', 0, 'decay', 0.2), 's("a").decay(.2)');
  assert.equal(setParam('s("a").decay(0.15)', 0, 'decay', 0.2), 's("a").decay(0.2)');
  assert.equal(setParam('s("a").delaysync(3/16)', 0, 'delaysync', 0.25), 's("a").delaysync(1/4)');
});

test('adds calls next to their relatives, in the usual order', () => {
  const code = 'note("c")\n  .s("sawtooth").lpf(700)\n  .decay(.15).gain(.5)';
  assert.equal(setParam(code, 0, 'lpenv', 3), code.replace('.lpf(700)', '.lpf(700).lpenv(3)'));
  assert.equal(setParam(code, 0, 'sustain', 0), code.replace('.decay(.15)', '.decay(.15).sustain(0)'));
  assert.equal(setParam(code, 0, 'attack', 0.1), code.replace('.decay(.15)', '.attack(.1).decay(.15)'));
  assert.equal(setParam(code, 0, 'room', 0.5), `${code}.room(.5)`);
  // .ds() fills in the sustain, so a new one has to come after it.
  assert.equal(setParam('s("a").ds(".1").gain(1)', 0, 'sustain', 0.4), 's("a").ds(".1").sustain(.4).gain(1)');
});

test('starts a new line when one gets long, and stays before drawing calls and special notes', () => {
  const long = '$: note("c e g b c e g b").s("sawtooth").lpf(1200).gain(.5)';
  assert.equal(setParam(long, 3, 'room', 0.5), `${long}\n  .room(.5)`);
  const full = 'n("0")\n  .s("sawtooth").lpf(600).decay(.15).sustain(0).gain(1.7).pan(.3)';
  assert.equal(setParam(full, 0, 'lpenv', 3), full.replace('lpf(600)', 'lpf(600).lpenv(3)\n  '));
  assert.equal(setParam('s("bd")._punchcard()', 0, 'room', 0.5), 's("bd").room(.5)._punchcard()');
  assert.equal(setParam('s("bd").fast(2).sometimes(x => x.lpf(300)).rev()', 0, 'lpf', 900), 's("bd").fast(2).lpf(900).sometimes(x => x.lpf(300)).rev()');
  assert.deepEqual(read('s("bd").sometimes(x => x.lpf(300))').inside.map((i) => [i.fn, i.sets]), [['sometimes', ['lpf']]]);
});

test('removing a step takes its calls out and leaves the rest as it was', () => {
  const code = 'note("c")\n  .s("sawtooth").lpf(700).lpq(4)\n  .decay(.15).sustain(0)\n  .gain(.5)';
  assert.equal(removeParams(code, 0, STAGE_PARAMS.filter), code.replace('.lpf(700).lpq(4)', ''));
  assert.equal(removeParams(code, 0, ['attack', 'decay', 'sustain', 'release']), code.replace('\n  .decay(.15).sustain(0)', ''));
  assert.equal(removeParams('s("a")\n  .lpf(3).gain(1)', 0, STAGE_PARAMS.filter), 's("a")\n  .gain(1)');
});

test('every layer of every song can be read, and every feeling applied to it is there and still runs', async () => {
  let layers = 0;
  for (const code of songs) {
    for (const part of partsOf(code)) {
      layers++;
      const sound = readSound(code, part.start);
      assert.ok(sound, part.name);
      assert.ok(sound.to <= part.end);
      for (const feel of FEELS) {
        const next = change(code, part.start, 'synth', feel.apply);
        const now = readSound(next, part.start)!;
        if (!Object.keys(feel.apply).some((p) => sound.settings[p as Param]?.value === null)) assert.ok(feel.is(now, 'synth'), `${feel.word}: ${next.slice(part.start, now.to)}`);
        const { pattern } = await core.evaluate(`${definitionsIn(next)}\n${playable(next, part.start)}`, transpiler);
        assert.ok(pattern.queryArc(0, 8).length);
        // Only this layer changed.
        assert.equal(next.slice(0, part.start), code.slice(0, part.start));
        assert.equal(next.slice(now.to), code.slice(sound.to));
      }
    }
  }
  assert.ok(layers > 25);
});

test('code without layers is one part; setup and broken code are none', () => {
  assert.equal(partsOf('setcpm(30)\nnote("c").s("sine")')[0].start, 11);
  assert.deepEqual(partsOf('setcpm(30)'), []);
  assert.deepEqual(partsOf('note("c"'), []);
  assert.equal(readSound('$: note("c"', 3), null);
  assert.equal(definitionsIn('const a = "0 2"\nsetcpm(20)\n$: n(a)'), 'const a = "0 2"');
});

test('the caret is in a layer on its label and in the comments below it', () => {
  const code = '// intro\na: s("bd")\n// about a\nb: s("hh")\n';
  const at = (text: string) => partAt(code, partsOf(code), code.indexOf(text))?.name;
  assert.deepEqual([at('intro'), at('a: s'), at('bd'), at('about'), at('b: s'), at('hh')], [undefined, 'a', 'a', 'a', 'b', 'b']);
});

test('setting one part of an envelope keeps the others where they were', () => {
  const code = 's("sawtooth")';
  const next = change(code, 0, 'synth', { attack: 0.2 });
  assert.equal(next, 's("sawtooth").attack(.2).decay(.05).sustain(.6)');
  assert.deepEqual(volumeOf(read(next), 'synth'), { ...volumeOf(read(code), 'synth'), attack: 0.2 });
  assert.equal(change('s("bd")', 0, 'sample', { attack: 0.2 }), 's("bd").attack(.2)');
  assert.equal(currentValue(read(code), 'synth', 0.5, 'sustain'), 0.6);
});

test('envelopes follow the audio engine', () => {
  const none = { attack: 0.001, decay: 0.05, sustain: 0.6, release: 0.01 };
  for (const a of [undefined, 0.1]) for (const d of [undefined, 0.2]) for (const s of [undefined, 0.5]) for (const r of [undefined, 0.3]) {
    const { attack, decay, sustain, release } = fillEnvelope(a, d, s, r, none);
    assert.deepEqual([attack, decay, sustain, release], getADSRValues([a, d, s, r], 'linear', Object.values(none)));
  }
  // Replay what it schedules on a pretend audio parameter.
  for (const curved of [false, true]) for (const held of [0.05, 0.15, 1]) for (const [lo, hi] of curved ? [[400, 3200], [3200, 400]] : [[0, 1]]) {
    const points: { t: number; v: number; ramp: boolean }[] = [];
    const ramp = (v: number, t: number) => points.push({ t, v, ramp: true });
    const e = { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 };
    getParamADSR({ setValueAtTime: (v: number, t: number) => points.push({ t, v, ramp: false }), linearRampToValueAtTime: ramp, exponentialRampToValueAtTime: ramp }, 0.1, 0.2, 0.5, 0.3, lo, hi, 0, held, curved ? 'exponential' : 'linear');
    for (let t = 0.01; t < held + 0.3; t += 0.02) {
      const i = points.findIndex((p) => p.t > t);
      const [p, q] = [points[i - 1], points[i]];
      const x = (t - p.t) / (q.t - p.t);
      const want = !q.ramp ? p.v : curved ? p.v * (q.v / p.v) ** x : p.v + (q.v - p.v) * x;
      const got = levelAt(e, held, t, lo, hi, curved);
      assert.ok(Math.abs(got - want) < 1e-6 * hi + 1e-6, `${curved} held ${held} at ${t}: ${got} is not ${want}`);
    }
  }
});

test('the filter curve peaks at its cutoff by its resonance, and moves by octaves', () => {
  assert.ok(Math.abs(passes('lowpass', 1000, 12, 1000) - 12) < 0.01);
  assert.ok(Math.abs(passes('highpass', 1000, 6, 1000) - 6) < 0.01);
  assert.ok(Math.abs(passes('lowpass', 1000, 0, 100)) < 0.1);
  assert.ok(passes('lowpass', 1000, 0, 8000) < -30);
  const f = filterOf(read('s("a").lpf(500).lpenv(2).lpattack(.1).lpdecay(.2)'));
  assert.ok(Math.abs(cutoffAt(f, 1, 0.1) - 2000) < 1);
  assert.equal(cutoffAt(filterOf(read('s("a").lpf(500)')), 1, 0.1), 500);
});

test('layers that share an echo or reverb but want different ones are found', () => {
  const [a, b, c] = ['s("a").delay(.5).delaytime(.2)', 's("a").delay(.3)', 's("a").room(.4)'].map(read);
  assert.deepEqual(sharedWith(a, [b, c], 0.5), [b]);
  assert.deepEqual(sharedWith(c, [a, b], 0.5), []);
  assert.deepEqual(sharedWith(read('s("a").delay(.5).delaytime(.2).orbit(2)'), [b], 0.5), []);
  assert.equal(freeOrbit([a, b, read('s("a").orbit(2)')]), 3);
});

test('what is so already is not written', () => {
  assert.equal(change('s("sawtooth")', 0, 'synth', { attack: 0, decay: 0.15, sustain: 0 }), 's("sawtooth").decay(.15).sustain(0)');
});

test('between finds the smallest change', () => {
  assert.equal(between('abc', 'abc'), null);
  assert.deepEqual(between('a(12)', 'a(132)'), { from: 3, to: 3, insert: '3' });
  assert.deepEqual(between('aa', 'a'), { from: 1, to: 2, insert: '' });
});

test("the mask of the song's sections stays last, and out of what is played alone", () => {
  const code = 's("sawtooth").decay(.1)\n  .mask("<0!8 1!8>")';
  assert.equal(setParam(code, 0, 'room', 0.4), 's("sawtooth").decay(.1).room(.4)\n  .mask("<0!8 1!8>")');
  assert.equal(playable(code, 0), 's("sawtooth").decay(.1)');
  // A mask that is part of the rhythm is sound like any other.
  assert.equal(playable('s("hh*8").mask("1 0 1 1")', 0), 's("hh*8").mask("1 0 1 1")');
});
