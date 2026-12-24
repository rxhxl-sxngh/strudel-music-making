import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeSong, encodeSong, hasSong, MAX_CODE_BYTES } from './link.ts';

const song = { code: 'setcpm(120/4)\n$: s("bd*4, [- sd]*2") // ünïcode 🎵 & = #\n'.repeat(5), name: 'Løfi & "rain" #1', view: 'orbit' };

test('round trip keeps code, name and view', async () => {
  assert.deepEqual(await decodeSong('#' + (await encodeSong(song))), song);
});

test('compression shortens real songs', async () => {
  assert.ok((await encodeSong(song)).length < Buffer.byteLength(song.code));
});

test('links from the first version still open', async () => {
  const old = Buffer.from(song.code).toString('base64url');
  assert.equal((await decodeSong('#code=' + old))?.code, song.code);
});

test('damaged, foreign and empty links give null', async () => {
  const good = '#' + (await encodeSong({ ...song, name: '', view: '' }));
  for (const h of [good.slice(0, 40), '#song=z!!!', '#song=xabc', '#song=', '#code=%%%', '#section', '']) assert.equal(await decodeSong(h), null, h);
  assert.equal(hasSong('#section'), false);
  assert.equal(hasSong('#song=z!!!'), true);
});

test('a small link that unpacks to a huge text is refused', async () => {
  assert.equal(await decodeSong('#' + (await encodeSong({ ...song, code: 'a'.repeat(MAX_CODE_BYTES * 20) }))), null);
});

test('names lose control characters and extra length', async () => {
  const out = await decodeSong('#' + (await encodeSong({ ...song, name: ' a\u202eb\n' + 'x'.repeat(200) })));
  assert.ok(out!.name.startsWith('a b x'));
  assert.equal(out!.name.length, 80);
});
