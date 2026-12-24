/*
 * What everything that reads or edits code as text needs. Offsets always count
 * from the start of the code.
 */

/** One replacement in the code. The same shape CodeMirror takes. */
export interface Change {
  from: number;
  to: number;
  insert: string;
}

/** Makes these edits, which must not overlap. Edits at the same place end up in the order given. */
export function applyChanges(code: string, changes: Change[]): string {
  return [...changes].sort((a, b) => a.from - b.from).reduceRight((out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to), code);
}

/** Comments and strings, in one pass so that quotes in comments and slashes in strings don't confuse it. */
export const OPAQUE = /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?/g;

/**
 * The comment or string that starts at `i`, for code that is walked character
 * by character and may be half typed. `end` is the offset after a comment, but
 * of the closing quote of a string, or of where the line or code ends without one.
 */
export function opaqueAt(code: string, i: number): { kind: 'comment' | 'string'; end: number } | null {
  const c = code[i];
  if (c === '/' && code[i + 1] === '/') {
    const newline = code.indexOf('\n', i);
    return { kind: 'comment', end: newline < 0 ? code.length : newline };
  }
  if (c === '/' && code[i + 1] === '*') {
    const close = code.indexOf('*/', i + 2);
    return { kind: 'comment', end: close < 0 ? code.length : close + 2 };
  }
  if (c !== '"' && c !== "'" && c !== '`') return null;
  let j = i + 1;
  while (j < code.length && code[j] !== c && (c === '`' || code[j] !== '\n')) j += code[j] === '\\' ? 2 : 1;
  return { kind: 'string', end: Math.min(j, code.length) };
}
