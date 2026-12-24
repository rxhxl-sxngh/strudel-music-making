import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChanges, OPAQUE, opaqueAt } from './codeText.ts';

test('edits are made whatever order they come in, and those at one place keep theirs', () => {
  const at = (from: number, to: number, insert: string) => ({ from, to, insert });
  assert.equal(applyChanges('abcd', [at(3, 4, 'D'), at(0, 1, 'A')]), 'AbcD');
  assert.equal(applyChanges('abcd', [at(2, 2, '1'), at(2, 2, '2')]), 'ab12cd');
  assert.equal(applyChanges('abcd', [at(1, 1, '+'), at(1, 3, '-')]), 'a+-d');
});

test('comments and strings are found, also half typed', () => {
  assert.deepEqual(opaqueAt('a // b\nc', 2), { kind: 'comment', end: 6 });
  assert.deepEqual(opaqueAt('/* " */ c', 0), { kind: 'comment', end: 7 });
  assert.deepEqual(opaqueAt('/* open', 0), { kind: 'comment', end: 7 });
  assert.deepEqual(opaqueAt('"a\\"b" c', 0), { kind: 'string', end: 5 });
  assert.deepEqual(opaqueAt('"open\nc', 0), { kind: 'string', end: 5 });
  assert.deepEqual(opaqueAt('`a\nb`', 0), { kind: 'string', end: 4 });
  assert.equal(opaqueAt('a / b', 2), null);
});

test('blanking comments and strings keeps the offsets', () => {
  const code = 's("a // b") // "c"\nx(\'d\')';
  assert.equal(code.replace(OPAQUE, (m) => ' '.repeat(m.length)), 's(        )       \nx(   )');
});
