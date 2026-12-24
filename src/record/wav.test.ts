import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, leadingSilence } from './wav.ts';

const chunks = [new Int16Array([0, 0, 0, 0]), new Int16Array([0, 500, 600, 700, 800, 900])];

test('finds the first sound, up to a limit', () => {
  assert.equal(leadingSilence(chunks, 100), 2);
  assert.equal(leadingSilence(chunks, 1), 1);
  assert.equal(leadingSilence([new Int16Array(8)], 100), 4);
});

test('writes a valid header and the samples after the cut', () => {
  const buf = encodeWav(chunks, { sampleRate: 48000, skip: 3 });
  const v = new DataView(buf);
  assert.equal(new TextDecoder().decode(buf.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint32(4, true), buf.byteLength - 8);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(40, true), buf.byteLength - 44);
  assert.deepEqual([...new Int16Array(buf, 44)], [600, 700, 800, 900]);
});

test('fades to zero at the end', () => {
  const out = new Int16Array(encodeWav([new Int16Array(20).fill(1000)], { sampleRate: 8000, fade: 5 }), 44);
  assert.equal(out[0], 1000);
  assert.deepEqual([out[18], out[19]], [0, 0]);
  assert.ok(out[12] < 1000 && out[12] > out[16]);
});
