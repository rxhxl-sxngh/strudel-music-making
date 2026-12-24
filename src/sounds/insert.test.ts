import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, planKit, planSound } from './insert.ts';
import { buildMachines, buildSounds, machineTitle, matches, type Sound } from './catalog.ts';

const machines = buildMachines({
  RolandTR909_bd: ['a', 'b'], RolandTR909_sd: ['a'], RolandTR909_hh: ['a'], RolandTR909_cp: ['a'], RolandTR909_oh: ['a'], RolandTR909_rim: ['a'],
  BossDR55_bd: ['a'], BossDR55_sd: ['a'], BossDR55_hh: ['a'], BossDR55_rim: ['a'],
});
const tr909 = machines.find((m) => m.id === 'RolandTR909')!;
const dr55 = machines.find((m) => m.id === 'BossDR55')!;
const part = (m: typeof tr909, p: string) => m.parts.find((x) => x.part === p)!;
const sounds = buildSounds(
  {
    cp: { data: { type: 'sample', samples: ['x', 'y'] } },
    bd: { data: { type: 'sample', samples: ['x'] } },
    arpy: { data: { type: 'sample', samples: ['x'] } },
    piano: { data: { type: 'sample', samples: { C2: ['x'], C3: ['y'] } } },
    mine: { data: { type: 'sample', samples: ['x'] } },
    sawtooth: { data: { type: 'synth' } },
    square: { data: { type: 'synth' } },
    white: { data: { type: 'synth' } },
    one: { data: { type: 'synth' } },
    saw: { data: { type: 'synth' } },
    gm_violin: { data: { type: 'soundfont' } },
    gm_bassoon: { data: { type: 'soundfont' } },
    rolandtr909_bd: { data: { type: 'sample', samples: ['x'] } },
  },
  new Set(['rolandtr909_bd']),
);
const get = (name: string): Sound => sounds.find((s) => s.name === name)!;

/** Runs a plan with | marking the cursor, and marks the resulting selection with «». */
function run(marked: string, plan: (code: string, caret: number) => ReturnType<typeof planSound>) {
  const caret = marked.indexOf('|');
  const code = marked.replace('|', '');
  const p = plan(code, caret < 0 ? code.length : caret);
  const out = applyPlan(code, p);
  return { p, out, marked: out.slice(0, p.select.from) + '«' + out.slice(p.select.from, p.select.to) + '»' + out.slice(p.select.to) };
}
const sound = (s: Sound, v = 0) => (code: string, caret: number) => planSound(code, caret, s, v);
const kit = (m: typeof tr909) => (code: string, caret: number) => planKit(code, caret, m);

test('swaps the sound under the cursor and keeps its rhythm', () => {
  assert.equal(run('$: s("bd s|d*2 hh")', sound(get('cp'))).marked, '$: s("bd «cp»*2 hh")');
  assert.equal(run('$: s("bd sd:3|*2 hh")', sound(get('cp'), 1)).marked, '$: s("bd «cp:1»*2 hh")');
  assert.equal(run('$: s("bd sd*|2 hh")', sound(get('cp'))).marked, '$: s("bd «cp»*2 hh")');
  assert.equal(run('$: s("bd(3,|8) hh")', sound(get('cp'))).marked, '$: s("«cp»(3,8) hh")');
  assert.equal(run('$: s("bd |- hh")', sound(get('cp'))).marked, '$: s("bd «cp» hh")');
  assert.equal(run('$: s("bd*4 80|8 hh")', sound(get('cp'))).marked, '$: s("bd*4 «cp» hh")');
});

test('adds at the cursor when there is nothing under it', () => {
  assert.equal(run('$: s("|")', sound(get('cp'))).marked, '$: s("«cp»")');
  assert.equal(run('$: s("bd  | hh")', sound(get('cp'))).marked, '$: s("bd  «cp» hh")');
  assert.equal(run('$: s("[| sd]")', sound(get('cp'))).marked, '$: s("[«cp» sd]")');
});

test('swaps the instrument of a melody from anywhere in its layer', () => {
  const r = run('$: s("bd*4")\nlead: n("0 |2 4").scale("C4:minor")\n  .s("sawtooth").lpf(800)', sound(get('gm_violin')));
  assert.equal(r.p.label, 'Swap sawtooth for gm_violin in lead');
  assert.match(r.marked, /\.s\("«gm_violin»"\)\.lpf\(800\)/);
  // A drum doesn't take over a melody.
  assert.equal(run('lead: n("0 |2 4").s("sawtooth")', sound(get('cp'))).p.kind, 'layer');
});

test('otherwise adds a layer, in the key of the song', () => {
  const code = 'setcpm(30)\n$: n("0 2").scale("D4:dorian").s("piano")\n\n|';
  const r = run(code, sound(get('square')));
  assert.equal(r.p.kind, 'layer');
  assert.match(r.out, /\nmelody: n\("0 2 4 2"\)\.scale\("D4:dorian"\)\n  \.s\("square"\)/);
  assert.match(run('', sound(get('cp'))).out, /^clap: s\("- cp - cp"\)/);
  assert.match(run('clap: s("cp")\n\n|', sound(get('cp'))).out, /\nclap2: /);
  assert.match(run('', sound(get('arpy'))).out, /scale\("C2:/);
  assert.match(run('', sound(part(tr909, 'hh'))).out, /^hats: s\("hh\*8"\)\.bank\("RolandTR909"\)/);
});

test('a new layer does not silence unlabelled code', () => {
  const r = run('setcpm(30)\nstack(s("bd"), s("hh*8"))\n|', sound(get('cp')));
  assert.match(r.marked, /^setcpm\(30\)\n\$: stack\(s\("bd"\), s\("hh\*8"\)\)\n\nclap: s\("- «cp» - cp"\)/);
  assert.match(run('setcpm(30)|', sound(get('cp'))).out, /^setcpm\(30\)\n\nclap/);
});

test('respects the bank of the layer', () => {
  assert.equal(run('$: s("b|d").bank("RolandTR909")', sound(part(tr909, 'cp'))).marked, '$: s("«cp»").bank("RolandTR909")');
  // cp from the plain pack would be looked up as RolandTR909_cp here, so it gets its own layer.
  assert.equal(run('$: s("b|d").bank("RolandTR909")', sound(get('cp'))).p.kind, 'layer');
  assert.equal(run('$: s("b|d hh")', sound(part(tr909, 'cp'))).marked, '$: s("«RolandTR909_cp» hh")');
});

test('kits go on the drum layers, and only there', () => {
  const code = 'drums: s("bd*4, [- cp]*2").gain(.9)\nhats: s("[- hh]*4")\nlead: n("0 2").s("sawtooth")\n|';
  const r = run(code, kit(tr909));
  assert.equal(r.out, 'drums: s("bd*4, [- cp]*2").bank("RolandTR909").gain(.9)\nhats: s("[- hh]*4").bank("RolandTR909")\nlead: n("0 2").s("sawtooth")\n');
  assert.equal(r.p.label, 'Use Roland TR-909 on drums, hats');
  assert.match(r.marked, /\]\*2"\)\.bank\("«RolandTR909»"\)/);
  // Only the layer with the cursor, when that is a drum layer; replaces an existing bank.
  assert.equal(run(r.out.replace('hats: s(', 'hats: |s('), kit(dr55)).out, r.out.replace('hh]*4").bank("RolandTR909")', 'hh]*4").bank("BossDR55")'));
});

test('kits translate sample-pack names and warn about missing parts', () => {
  const r = run('drums: |s("bd ~ sn ~, hh:1*4")\n  .lpf(3500)', kit(tr909));
  assert.equal(r.marked, 'drums: s("bd ~ sd ~, hh:1*4").bank("«RolandTR909»")\n  .lpf(3500)');
  assert.match(run('drums: |s("bd cp")', kit(dr55)).p.note!, /no cp \(clap\)/);
  assert.match(run('', kit(tr909)).out, /^drums: s\("bd\*4, - sd - sd, hh\*8"\)\n  \.bank\("RolandTR909"\)/);
});

test('comments are not code', () => {
  assert.equal(run('// s("bd")\n|', kit(tr909)).p.kind, 'layer');
  assert.equal(run('// s("b|d")', sound(get('cp'))).p.kind, 'layer');
});

test('catalog', () => {
  assert.equal(machineTitle('RolandTR505'), 'Roland TR-505');
  assert.equal(machineTitle('SequentialCircuitsDrumtracks'), 'Sequential Circuits Drumtracks');
  assert.equal(machines[0].id, 'RolandTR909');
  assert.deepEqual(tr909.parts.slice(0, 3).map((p) => p.part), ['bd', 'sd', 'hh']);
  assert.ok(!sounds.some((s) => ['one', 'saw', 'rolandtr909_bd'].includes(s.name)));
  assert.equal(get('mine').category, 'other');
  assert.equal(get('piano').pitched, true);
  assert.equal(get('arpy').pitched, false);
  assert.equal(get('gm_bassoon').role, 'melodic');
  assert.ok(matches('tr909 clap', 'Roland TR-909', 'clap'));
  assert.ok(!matches('violin', 'Roland TR-909'));
});
