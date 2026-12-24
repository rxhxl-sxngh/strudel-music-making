import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { examples } from '../examples.ts';
import { questCode, quests, solvedLayers } from '../quests/quests.ts';
import { starterCode, starters } from '../starters/starters.ts';
import { review } from './check.ts';
import { knownFrom } from './known.ts';
import { explainError } from './runtime.ts';
import { applyChanges, type Mistake } from './types.ts';

await core.evalScope(core, mini, tonal, { samples: () => {} });
// These come from @strudel/draw, which needs a browser.
for (const view of ['pianoroll', '_punchcard']) {
  core.Pattern.prototype[view] = function (this: unknown) {
    return this;
  };
}

const RECORDED = 'bd sd sn hh oh cp rim cr 808 808bd 808sd 808hc 808oh piano bass casio jazz gm_epiano1 gm_vibraphone gm_flute gm_piano gm_pad_warm gm_acoustic_guitar_nylon gm_violin rolandtr909_bd rolandtr909_sd rolandtr909_hh rolandtr909_cp'.split(' ');
const SYNTHS = 'sawtooth saw square triangle tri sine supersaw white pink'.split(' ');
const registry = Object.fromEntries([...RECORDED.map((s) => [s, { data: { type: 'sample' } }]), ...SYNTHS.map((s) => [s, { data: { type: 'synth' } }])]);
let loaded = true;
const known = knownFrom([core, mini, tonal], { sounds: () => registry, banks: () => ['RolandTR909', 'RolandTR808'], loaded: () => loaded });

/** Runs code the way the editor does and returns what the person would be told. */
async function told(code: string): Promise<Mistake[]> {
  let error: unknown;
  const log = [console.log, console.error, console.warn] as const;
  console.log = console.error = console.warn = () => {};
  try {
    const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
    const pattern = await repl.evaluate(code, false);
    return error ? [explainError(code, error, known)] : review(code, pattern, known).mistakes;
  } finally {
    [console.log, console.error, console.warn] = log;
  }
}

/**
 * [the code, words the message must have, the marked text, the code after its first fix].
 * Every fixed program must then run without a single complaint.
 */
const cases: [string, RegExp, string, string?][] = [
  // the three that started this
  ['$: s("bdd sd")', /no sound called `bdd`.*Did you mean `bd` \(kick drum\)/, 'bdd', '$: s("bd sd")'],
  ['s("bd*4")\nnote("c3 e3")', /line is silent.*only the last line plays/, 's("bd*4")', '$: s("bd*4")\n$: note("c3 e3")'],
  ['$: s("bd [sd hh")', /`\[` is never closed/, '[', '$: s("bd [sd hh]")'],

  // patterns that can't be read
  ['s("bd <sd hh")', /one item per loop/, '<', 's("bd <sd hh>")'],
  ['s("bd(3,8 sd")', /never closed/, '(', 's("bd(3,8) sd")'],
  ['s("bd] sd")', /closes nothing/, ']', 's("bd sd")'],
  ['s("<[bd sd> hh")', /needs its `]`/, '[', 's("<[bd sd]> hh")'],
  ['s("[bd sd) hh")', /opens with `\[` but closes with `\)`/, ')', 's("[bd sd] hh")'],
  ['s("bd(3 8)")', /commas between/, '(3 8)', 's("bd(3,8)")'],
  ['s("bd(3)")', /two numbers/, '(3)', 's("bd(3,8)")'],
  ['s("bd*")', /needs a number/, '*', 's("bd")'],
  ['s("bd*4x")', /plain number/, '4x', 's("bd*4")'],
  ['s("bd / sd")', /slows a step/, 'sd', 's("bd  sd")'],
  ['s("bd, ")', /nothing comes after/, ',', 's("bd ")'],
  ['s("")', /nothing between these quotes/, '""', 's("~")'],
  ['s("bd & sd")', /`&` has no meaning/, '&', 's("bd  sd")'],
  ['s("🥁 bd")', /`🥁` has no meaning/, '🥁', 's(" bd")'],
  ['note("c♯3").s("saw")', /`#`/, '♯', 'note("c#3").s("saw")'],
  ['s("bd*2").every(4, "fast(2)")', /without quotes/, 'fast(2)', 's("bd*2").every(4, x => x.fast(2))'],

  // code that can't be read
  ['s("bd"', /never closed/, 's(', 's("bd")'],
  ['$: s("bd"\n$: s("hh")', /never closed/, 's(', '$: s("bd")\n$: s("hh")'],
  ['drums: s("bd"\nhats: s("hh")', /never closed/, 's(', 'drums: s("bd")\nhats: s("hh")'],
  ['$: s("bd".gain(.5)\n$: s("hh")', /never closed/, 's(', '$: s("bd").gain(.5)\n$: s("hh")'],
  ['s("bd"))', /closes nothing/, ')', 's("bd")'],
  ['s("bd"]', /has to be `\)`/, ']', 's("bd")'],
  ['s("bd)', /never closed/, '"bd', 's("bd")'],
  ['$: s("bd sd).gain(.5)\n$: s("hh")', /never closed/, '"bd sd', '$: s("bd sd").gain(.5)\n$: s("hh")'],
  ['s("bd', /never closed/, '"bd', 's("bd")'],
  ['s("bd sd\nhh")', /stay on one line/, '"bd sd', 's(`bd sd\nhh`)'],
  [`s('bd")`, /Both ends/, `'bd"`, 's("bd")'],
  [`note("c3').s("saw")`, /Both ends/, `"c3'`, 'note("c3").s("saw")'],
  ['s(“bd sd”)', /curly quotes/, '“', 's("bd sd")'],
  ['s("bd").gain(.5) lpf(800)', /chained with a dot/, 'lpf', 's("bd").gain(.5).lpf(800)'],
  ['s("bd")gain(.5)', /chained with a dot/, 'gain', 's("bd").gain(.5)'],
  ['s("bd").gain(.5 lpf(800)', /has to close before/, '(', 's("bd").gain(.5).lpf(800)'],
  ['s("bd")..gain(.5)', /One dot/, '..', 's("bd").gain(.5)'],
  ['s("bd").gain(.5).', /followed by a function/, '.', 's("bd").gain(.5)'],
  ['$: s("bd");\n  .lpf(800)', /`;` ends the layer/, ';', '$: s("bd")\n  .lpf(800)'],
  ['stack(s("bd") s("hh"))', /comma between its layers/, 's', 'stack(s("bd"), s("hh"))'],
  ['stack(\n  s("bd")\n  s("hh")\n)', /comma between its layers/, ')', 'stack(\n  s("bd"),\n  s("hh")\n)'],
  ['hi-hat: s("hh")', /can't be a layer's name/, 'hi-hat', 'hi_hat: s("hh")'],
  ['2nd: s("hh")', /can't be a layer's name/, '2nd', 'part2nd: s("hh")'],
  ['break: s("hh")', /already means something/, 'break', 'break1: s("hh")'],
  ['$ s("hh")', /needs a colon/, '$', '$: s("hh")'],
  ['drums s("hh")', /needs a colon/, 'drums', 'drums: s("hh")'],
  ['# my beat\ns("bd")', /Comments start with/, '# my beat', '// my beat\ns("bd")'],
  ['s("bd" "sd")', /one pair of quotes/, '" "', 's("bd sd")'],
  ['s "bd"', /round brackets/, 's "bd"', 's("bd")'],
  ['s(bd sd)', /double quotes/, 'bd sd', 's("bd sd")'],
  ['s("bd").gain(.5 1)', /double quotes/, '.5 1', 's("bd").gain(".5 1")'],
  ['s("bd").lpf(800hz)', /just the number/, 'hz', 's("bd").lpf(800)'],
  ['$:', /still empty/, ':', '$: s("bd*4")'],

  // names that don't exist
  ['s(bd)', /`bd` is a sound \(kick drum\).*double quotes/, 'bd', 's("bd")'],
  ['note(c3)', /is a note/, 'c3', 'note("c3")'],
  ['sond("bd")', /Did you mean `sound`/, 'sond', 'sound("bd")'],
  ['s("bd").lpff(800)', /no `\.lpff\(\)`.*`lpf`/, 'lpff', 's("bd").lpf(800)'],
  ['s("bd").Gain(.5)', /`gain`/, 'Gain', 's("bd").gain(.5)'],
  ['s("bd").volume(.5)', /`gain`/, 'volume', 's("bd").gain(.5)'],
  ['s("bd").reverb(.5)', /`room`/, 'reverb', 's("bd").room(.5)'],
  ['drums = s("bd")', /use a colon/, 'drums', 'drums: s("bd")'],
  ['setbpm(120)\n$: s("bd")', /loops per minute/, 'setbpm', 'setcpm(120/4)\n$: s("bd")'],
  ['$; s("bd")', /with a colon/, '$', '$: s("bd")'],
  ['$: s("bd sd").rev', /round brackets/, 'rev', '$: s("bd sd").rev()'],
  ['s("bd sd").rev', /round brackets/, 'rev', 's("bd sd").rev()'],
  ['s("bd").lpf(sine.range(200))', /needs 2 values/, 'range'],
  ['let s = 3\nnote("c3").s("saw")\ns("bd")', /hides Strudel's own/, 's'],
  ['s("bd").every(4, "rev()").gain(.5)', /without quotes/, 'rev()', 's("bd").every(4, x => x.rev()).gain(.5)'],
  ['s("bd()")', /are empty/, 'bd()', 's("bd(3,8)")'],
  ['samples("github:x/y")\ns("bd")', /single quotes/, '"github:x/y"', "samples('github:x/y')\ns(\"bd\")"],
  ['$: 5', /has to be a pattern/, '5'],

  // runs, but not the way it looks
  ['drums: s("bd")\ns("hh")', /needs a name or `\$:`/, 's("hh")', 'drums: s("bd")\n$: s("hh")'],
  ['s("bd")\nsetcpm(30)', /ends with something else/, 's("bd")', '$: s("bd")\nsetcpm(30)'],
  ['$: s("bd")\nlpf(800)', /not connected/, 'lpf', '$: s("bd")\n.lpf(800)'],
  ['$: note("c3")\n  s("saw")', /not connected/, 's', '$: note("c3")\n  .s("saw")'],
  ['drums: s("bd")\ndrums: s("hh")', /Two layers are called/, 'drums', 'drums: s("bd")\ndrums2: s("hh")'],
  ['Snare: s("sd")\nkick: s("bd")', /means solo/, 'Snare', 'snare: s("sd")\nkick: s("bd")'],
  ["s('bd sd')", /Single quotes/, "'bd sd'", 's("bd sd")'],
  ['s("bd").gain(0,5)', /written with a dot/, '0,5', 's("bd").gain(0.5)'],
  ['s("bd").jux("rev")', /without quotes/, '"rev"', 's("bd").jux(rev)'],
  ['setcpm(120)\n$: s("bd")', /120 whole loops per minute/, '120', 'setcpm(120/4)\n$: s("bd")'],
  ['s("kick snare")', /`kick`.*`bd` \(kick drum\)/, 'kick', 's("bd snare")'],
  ['s("guitar").note("c3")', /gm_acoustic_guitar_nylon/, 'guitar', 's("gm_acoustic_guitar_nylon").note("c3")'],
  ['s("violin")', /gm_violin/, 'violin', 's("gm_violin")'],
  ['s("bd3")', /variation of `bd`/, 'bd3', 's("bd:3")'],
  ['s("bd.sd")', /separated by spaces/, 'bd.sd', 's("bd sd")'],
  ['s("bd -- sd")', /one `~`/, '--', 's("bd ~ ~ sd")'],
  ['s("qwertyuiop")', /Sounds tab/, 'qwertyuiop'],
  ['s("c3 e3")', /is a note/, 'c3', 'note("c3 e3")'],
  ['s("bd").bank("RolandTR99")', /no drum machine/, 'RolandTR99', 's("bd").bank("RolandTR909")'],
  ['s("bd").bank("tr909")', /`RolandTR909`/, 'tr909', 's("bd").bank("RolandTR909")'],
  ['s("rim").bank("RolandTR909")', /has no `rim`.*`bd`/, 'rim'],
  ['s("sawtooth").bank("RolandTR909")', /is a synth/, 'sawtooth'],
  ['note("h3 c3")', /a to g/, 'h3', 'note("b3 c3")'],
  ['note("bd sd")', /is a sound, not a note/, 'bd', 's("bd sd")'],
  ['note("0 2 4")', /Too low to hear/, '0', 'n("0 2 4").scale("C4:minor:pentatonic")'],
  ['note("c14")', /higher than speakers/, 'c14'],
  ['n("0 2 4")', /same note/, 'n("0 2 4")', 'n("0 2 4").scale("C4:minor:pentatonic")'],
  ['n("0 2 4").s("sawtooth")', /same note/, 'n("0 2 4")', 'n("0 2 4").scale("C4:minor:pentatonic").s("sawtooth")'],
  ['chord("<Cm Ab>")', /\.voicing\(\)/, 'Cm', 'chord("<Cm Ab>").voicing()'],
  ['chord("<Cm Hm>").voicing()', /doesn't know the chord `Hm`/, 'Hm'],
  ['chord("Cmin7").voicing()', /writes the chord `Cmin7` as `Cm7`/, 'Cmin7', 'chord("Cm7").voicing()'],
  ['chord("am").voicing()', /as `Am`/, 'am', 'chord("Am").voicing()'],
  ['n("0 2").scale("C4:minorr")', /`C4:minor`/, 'C4:minorr', 'n("0 2").scale("C4:minor")'],
  ['n("0 2").scale("C4 minor")', /Join the words/, 'C4 minor', 'n("0 2").scale("C4:minor")'],
  ['n("0 2").scale("C4:minor pentatonic")', /Join the words/, 'C4:minor pentatonic', 'n("0 2").scale("C4:minor:pentatonic")'],
  ['n("0 2").scale("C4")', /only the home note/, 'C4', 'n("0 2").scale("C4:minor")'],
  ['$: "bd sd"', /nothing says what to do/, 'bd', '$: s("bd sd")'],
  ['s("bd").gain("loud")', /needs a number/, 'loud'],
  ['s("bd").gain("80")', /80 times as loud/, '80', 's("bd").gain("0.8")'],
  ['s("saw").lpf(".5")', /hertz/, '.5'],
];

for (const [code, words, marked, fixed] of cases) {
  test(`explains ${JSON.stringify(code)}`, async () => {
    const mistakes = await told(code);
    const hit = mistakes.find((m) => words.test(m.text));
    assert.ok(hit, `said: ${mistakes.map((m) => m.text).join(' | ') || 'nothing'}`);
    assert.equal(code.slice(hit.spots[0].from, hit.spots[0].to), marked);
    assert.equal(hit.fixes[0] && applyChanges(code, hit.fixes[0].changes), fixed);
    // The "kick snare" fix leaves snare for the next round.
    if (fixed && !/snare"/.test(fixed)) assert.deepEqual((await told(fixed)).map((m) => m.text), []);
  });
}

test('says nothing about the songs the app itself offers', async () => {
  const songs = [
    ...examples.map((e) => e.code),
    ...starters.flatMap((s) => [starterCode(s), starterCode(s, true)]),
    ...quests.flatMap((_, i) => [questCode(i), Object.entries(solvedLayers(i)).map(([l, c]) => `${l}: ${c}`).join('\n')]),
  ];
  for (const song of songs) assert.deepEqual((await told(song)).map((m) => m.text), [], song);
});

test('says nothing about code that is fine', async () => {
  const fine = [
    's("bd sd")', 's("bd").fast(2)', '$: s("bd ~ - _")', 'S$: s("bd")\n$: s("hh")', '_drums: s("bd")\n$: s("hh")', 'const beat = s("bd")\n$: beat',
    'const beat = s("bd")\nbeat.fast(2)', "s('bd').p('drums')\ns('hh').p('hats')", 'setcpm(30)\ns("bd")', "samples('github:x/y')\ns('bd')", 'note("60 64 67")', 'note("c3").s("piano")', 'n("0 1 2").s("jazz")',
    'n("0 2").scale("C:<major minor>")', 'n("0 2").scale("C4:minor:pentatonic")', "n('0').scale('C4 minor')", 'chord("<C^7 Dm7 G7 F#m7b5>").voicing()', 's("BD SD")', 's("bd").bank("rolandtr909")',
    '$: s("bd").every(4, fast(2)).jux(rev)', 'all(x => x.room(.5))\n$: s("bd")', '$: s("bd").gain(sine.range(.2, 1))', '// only a comment\n$: s("bd")', 'stack(\n  s("bd"),\n  note("c3").s("saw")\n)', '$: s("bd").lpf("<400 800>").gain(".5 1")',
    'function f(x) { return x.fast(2) }\n$: f(s("bd"))', '$: note("c3").add(note("12"))', 'let x = 3\n$: s("bd").fast(x)',
  ];
  for (const code of fine) assert.deepEqual((await told(code)).map((m) => m.text), [], code);
});

test("doesn't call a sound misspelt while the sounds are still loading", async () => {
  loaded = false;
  try {
    const [m] = await told('s("gretsch")');
    assert.match(m.text, /haven't loaded/);
    assert.equal(m.fixes.length, 0);
  } finally {
    loaded = true;
  }
});

test('code that runs but plays nothing is noticed, unless it is muted on purpose', () => {
  const silence = core.silence;
  assert.equal(review('setcpm(30)', silence, known).silent, true);
  assert.equal(review('$: s("bd").mask("0")', silence, known).silent, false);
});
