import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickFormat } from './format.ts';

const browser = (...can: string[]) => pickFormat((mime) => can.some((c) => mime.startsWith(c)));

test('MP4 that opens everywhere comes first', () => {
  const chrome = browser('video/webm', 'video/mp4;codecs=avc1.640028,opus', 'video/mp4;codecs=avc1.640028,mp4a')!;
  assert.equal(chrome.ext, 'mp4');
  assert.ok(chrome.everywhere);
});

test('Firefox gets WebM, and is told that not every app opens it', () => {
  const firefox = browser('video/webm;codecs=vp8')!;
  assert.equal(firefox.ext, 'webm');
  assert.ok(!firefox.everywhere);
});

test('no video at all is an answer too', () => {
  assert.equal(browser(), null);
});
