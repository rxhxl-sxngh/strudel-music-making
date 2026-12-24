import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namedSounds } from './namedSounds.ts';

const names = (code: string) => namedSounds(code).map(({ s, n, bank }) => `${bank ? `${bank}_` : ''}${s}:${n}`);

test('finds drums, variations and names that start with a digit', () => {
  assert.deepEqual(names('drums: s("bd*4, ~ sn ~ [sn hh:3]*2, 808hc!4")'), ['bd:0', 'sn:0', 'hh:3', '808hc:0']);
});

test('a bank belongs to its own layer', () => {
  assert.deepEqual(names('a: s("bd").bank("RolandTR909")\nb: sound("cp")'), ['RolandTR909_bd:0', 'cp:0']);
});

test('comments and other strings do not count', () => {
  assert.deepEqual(names('a: note("c2 e2").s("sawtooth")\n// Try: s("gabba")\n'), ['sawtooth:0']);
});
