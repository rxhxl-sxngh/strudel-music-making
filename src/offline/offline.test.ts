import assert from 'node:assert/strict';
import test from 'node:test';
import { isSoundFile, isSoundList, overflow } from './files.ts';
import { isUsedIn, missingText } from './words.ts';

test('tells sounds from everything else', () => {
  for (const url of ['https://raw.githubusercontent.com/a/b/main/bd/BT0A0D0.wav', 'https://x.org/Kick%20%231.WAV?v=2', 'https://felixroos.github.io/webaudiofontdata/sound/0000_JCLive_sf2_file.js']) {
    assert.ok(isSoundFile(url), url);
  }
  for (const url of ['https://raw.githubusercontent.com/a/b/main/strudel.json', 'https://x.org/app.js', 'data:audio/wav;base64,AAAA', 'blob:https://x.org/1']) {
    assert.ok(!isSoundFile(url), url);
  }
  assert.ok(isSoundList('https://raw.githubusercontent.com/a/b/main/strudel.json'));
});

test('makes room by dropping what was not played for longest', () => {
  const shelf = { a: { size: 40, used: 3 }, b: { size: 40, used: 1 }, c: { size: 40, used: 2 } };
  assert.deepEqual(overflow(shelf, 120), []);
  assert.deepEqual(overflow(shelf, 100), ['b']);
  assert.deepEqual(overflow(shelf, 50), ['b', 'c']);
  assert.deepEqual(overflow(shelf, -1), ['b', 'c', 'a']);
});

test('only names sounds the song uses', () => {
  const code = '$: s("bd hh").bank("RolandTR909")\n$: note("c3").s("gm_epiano1")';
  assert.ok(isUsedIn(code, 'rolandtr909_bd'));
  assert.ok(isUsedIn(code, 'gm_epiano1'));
  assert.ok(!isUsedIn(code, 'rolandtr909_sd'));
  assert.ok(!isUsedIn(code, 'rolandtr808_bd'));
  assert.ok(!isUsedIn(code, 'casio'));
});

test('says which sounds are missing', () => {
  assert.equal(missingText(['bd'], false), "You're offline, and bd isn't on this device yet, so it stays silent until you're back online.");
  assert.match(missingText(['bd', 'hh'], true), /^bd and hh haven't downloaded yet/);
  assert.match(missingText(['a', 'b', 'c', 'd', 'e'], true), /^a, b, c and 2 more sounds haven't/);
});
