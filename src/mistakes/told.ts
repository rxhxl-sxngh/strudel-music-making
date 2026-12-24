/* Test helper: runs code the way the editor does and returns what the person would be told. */
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { transpiler } from '@strudel/transpiler';
import { review } from './check.ts';
import { knownFrom } from './known.ts';
import { explainError } from './runtime.ts';
import type { Mistake } from './types.ts';

await core.evalScope(core, mini, tonal, { samples: () => {} });
// These come from @strudel/draw, which needs a browser.
for (const view of ['pianoroll', '_punchcard']) {
  core.Pattern.prototype[view] = function (this: unknown) {
    return this;
  };
}

const RECORDED = 'bd sd sn hh oh cp rim cr 808 808bd 808sd 808hc 808oh piano bass casio jazz gm_epiano1 gm_vibraphone gm_flute gm_piano gm_pad_warm gm_pad_choir gm_kalimba gm_acoustic_guitar_nylon gm_violin rolandtr909_bd rolandtr909_sd rolandtr909_hh rolandtr909_cp'.split(' ');
const SYNTHS = 'sawtooth saw square triangle tri sine supersaw white pink'.split(' ');
export const registry = Object.fromEntries([...RECORDED.map((s) => [s, { data: { type: 'sample' } }]), ...SYNTHS.map((s) => [s, { data: { type: 'synth' } }])]);
export const sounds = { loaded: true };
export const known = knownFrom([core, mini, tonal], { sounds: () => registry, banks: () => ['RolandTR909', 'RolandTR808'], loaded: () => sounds.loaded });

export async function told(code: string): Promise<Mistake[]> {
  let error: unknown;
  const log = [console.log, console.error, console.warn] as const;
  console.log = console.error = console.warn = () => {};
  try {
    const repl = (core as any).repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError: (e: unknown) => (error = e) });
    const pattern = await repl.evaluate(code, false);
    return error ? [explainError(code, error, known)] : review(code, pattern, known).mistakes;
  } finally {
    [console.log, console.error, console.warn] = log;
  }
}
