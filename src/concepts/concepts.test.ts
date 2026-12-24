import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@strudel/core';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import { transpiler } from '@strudel/transpiler';
import { cardById, cards } from './cards.ts';
import { findSpots, spotAt } from './spots.ts';

await core.evalScope(core, mini, tonal, webaudio);

const events = async (code: string, cycles: number) => {
  const { pattern } = await core.evaluate(code, transpiler);
  return pattern
    .queryArc(0, cycles)
    .filter((h: any) => h.hasOnset())
    .map((h: any) => JSON.stringify([+h.whole.begin, +h.duration, h.value]))
    .sort();
};

for (const card of cards) {
  test(`card ${card.id}: both snippets run and differ`, async () => {
    const [a, b] = card.play ?? [card.before, card.after];
    const before = await events(a, card.cycles ?? 1);
    const after = await events(b, card.cycles ?? 1);
    assert.ok(before.length, 'before is silent');
    assert.ok(after.length, 'after is silent');
    assert.notDeepEqual(before, after);
    // The after snippet should be about the card's own function or symbol.
    assert.ok(
      findSpots(card.after).some((s) => s.card === card.id),
      `after doesn't use ${card.names[0]}`,
    );
  });
}

test('names are unique, real Strudel functions, and links resolve', () => {
  const names = cards.flatMap((c) => c.names);
  assert.equal(new Set(names).size, names.length);
  assert.equal(cardById.size, cards.length);
  // These are added by the REPL, not the core package.
  const repl = ['setcpm', 'setcps', 'hush'];
  for (const n of names.filter((n) => /^\w/.test(n) && !repl.includes(n))) {
    assert.ok(n in core.Pattern.prototype || n in globalThis, `${n} doesn't exist in Strudel`);
  }
  for (const c of cards) for (const id of c.see ?? []) assert.ok(cardById.has(id), `${c.id} links to ${id}`);
});

const found = (code: string) => findSpots(code).map((s) => `${code.slice(s.from, s.to)}=${s.card}`);

test('finds functions, not strings, comments, labels or lookalikes', () => {
  assert.deepEqual(found(`// s("x")\nbass: note('fast(2)').s ("a").jux(rev) /* rev() */`), ['note=note', 's=s', 'jux=jux', 'rev=rev']);
  assert.deepEqual(found('rev: myrev(1).gain(sine.range(1, 2))'), ['gain=gain', 'sine=signal', 'range=range']);
  assert.deepEqual(found('s("https://x.y"'), ['s=s', ':=variant', '/=slowdown', '/=slowdown']);
});

test('finds mini-notation symbols', () => {
  assert.deepEqual(
    findSpots('n("<-1 -> [a - b]*2, bd(3,8)")').filter((s) => s.symbol).map((s) => s.card),
    ['alternate', 'rest', 'alternate', 'steps', 'rest', 'steps', 'repeat', 'layers', 'euclid-mini', 'euclid-mini', 'euclid-mini'],
  );
});

test('spotAt covers a name and its right edge', () => {
  const spots = findSpots('s("a").fast(2)');
  assert.equal(spotAt(spots, 7)?.card, 'fast');
  assert.equal(spotAt(spots, 11)?.card, 'fast');
  assert.equal(spotAt(spots, 3), undefined);
});
