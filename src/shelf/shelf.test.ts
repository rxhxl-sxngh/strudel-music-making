import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Shelf, songTitle } from './shelf.ts';

function store(limit = Infinity) {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error('full');
      data.set(k, v);
    },
  };
}

test('keeps songs newest first, each once', () => {
  const shelf = new Shelf(store(), () => false);
  shelf.keep('a', 1);
  shelf.keep('b', 2);
  shelf.keep('a', 3);
  assert.deepEqual(shelf.songs(), [{ code: 'a', time: 3 }, { code: 'b', time: 2 }]);
});

test('skips blank code and code the app ships', () => {
  const shelf = new Shelf(store(), (c) => c === 'example');
  shelf.keep(' \n');
  shelf.keep(null);
  shelf.keep('example');
  assert.deepEqual(shelf.songs(), []);
});

test('drops the oldest songs when storage is full', () => {
  const shelf = new Shelf(store(80), () => false);
  for (let i = 0; i < 6; i++) shelf.keep(`song ${i} `.repeat(2), i);
  const songs = shelf.songs();
  assert.equal(songs[0].time, 5);
  assert.ok(songs.length >= 1 && songs.length < 6);
});

test('survives damaged storage', () => {
  const s = store();
  s.setItem('smm:shelf', '{oops');
  const shelf = new Shelf(s, () => false);
  shelf.keep('a', 1);
  assert.equal(shelf.songs().length, 1);
});

test('names a song after its first comment, or its first line', () => {
  assert.equal(songTitle('setcpm(30)\n// My tune\ns("bd")'), 'My tune');
  assert.equal(songTitle('\ns("bd")'), 's("bd")');
});
