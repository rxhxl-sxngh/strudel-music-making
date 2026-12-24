import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { starterCode, starters } from '../starters/starters.ts';
import { review } from './check.ts';
import { knownFrom } from './known.ts';
import { explainError } from './runtime.ts';
import { parseCode } from './scan.ts';
import { applyChanges } from './types.ts';

await core.evalScope(core, mini, tonal);
const known = knownFrom([core, mini, tonal], { sounds: () => ({}), banks: () => [], loaded: () => true });

/** The same "random" numbers on every run, so a failure can be repeated. */
function dice(seed: number) {
  return (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
}

test('whatever is broken, there is an answer in words with a place inside the code', () => {
  const roll = dice(7);
  const slips = `()[]{}<>"'\`.,;:*/!@?~$#%&=0a é`;
  let broken = 0;
  for (let i = 0; i < 1500; i++) {
    let code = starterCode(starters[i % starters.length]).slice(0, 500);
    for (let k = 0; k <= roll(2); k++) {
      const at = roll(code.length);
      code = code.slice(0, at) + (roll(2) ? slips[roll(slips.length)] : '') + code.slice(at + roll(3));
    }
    review(code, undefined, known);
    const parsed = parseCode(code);
    if (!('error' in parsed)) continue;
    broken++;
    const m = explainError(code, parsed.error, known);
    assert.ok(m.text && !/undefined|NaN/.test(m.text), `${m.text}\n${code}`);
    for (const s of m.spots) assert.ok(s.from >= 0 && s.from < s.to && s.to <= code.length, `${JSON.stringify(m)}\n${code}`);
    for (const f of m.fixes) assert.notEqual(applyChanges(code, f.changes), code);
  }
  assert.ok(broken > 300);
});
