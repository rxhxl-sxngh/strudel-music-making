import { mini2ast } from '@strudel/mini';
import { applyChanges, type Fix, type Spot } from './types.ts';

/*
 * Mistakes inside a "quoted pattern". Strudel's own parser says whether it can
 * be read and where reading stopped; the words come from looking at the text.
 */

export interface MiniMistake {
  /** Offsets inside the string. */
  spot: Spot;
  text: string;
  fix?: Fix;
}

/** Where the pattern stops making sense, as an offset into it, or null when it is fine. */
export function miniErrorAt(content: string): number | null {
  try {
    // The parser only tells the line, so hand it a stand-in where every character is one.
    mini2ast(`"${content}"`, 0, '\n'.repeat(content.length + 3));
    return null;
  } catch (e) {
    const line = Number(/at line (\d+)/.exec(String((e as Error).message))?.[1] ?? 2);
    return Math.max(0, Math.min(content.length, line - 2));
  }
}

const CLOSE: Record<string, string> = { '[': ']', '<': '>', '{': '}', '(': ')' };
const OPEN: Record<string, string> = Object.fromEntries(Object.entries(CLOSE).map(([o, c]) => [c, o]));
const JOBS: Record<string, string> = {
  '[': 'which squeezes several steps into one',
  '<': 'which plays one item per loop',
  '{': 'which loops its steps at their own speed',
  '(': 'which spreads hits evenly, as in `bd(3,8)`',
};

function brackets(content: string): { unclosed: number[]; stray?: number; wrong?: { open: number; close: number } } {
  const open: number[] = [];
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (CLOSE[c]) open.push(i);
    else if (OPEN[c]) {
      if (!open.length) return { unclosed: open, stray: i };
      if (content[open.at(-1)!] !== OPEN[c]) return { unclosed: open, wrong: { open: open.at(-1)!, close: i } };
      open.pop();
    }
  }
  return { unclosed: open };
}

/** Only offer an edit that gets the parser further than it got before. */
function checked(content: string, at: number, fix: Fix | undefined): Fix | undefined {
  if (!fix) return;
  const after = miniErrorAt(applyChanges(content, fix.changes));
  const shift = fix.changes.reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);
  return after === null || after > at + Math.max(0, shift) ? fix : undefined;
}

const insert = (at: number, text: string, label = `Add ${text}`): Fix => ({ label, changes: [{ from: at, to: at, insert: text }] });
const remove = (from: number, to: number, what: string): Fix => ({ label: `Remove ${what}`, changes: [{ from, to, insert: '' }] });

/** What is wrong with a pattern the parser can't read. Null when it can. `isFunction` tells rev(3,8) from bd(3,8). */
export function explainMini(content: string, isFunction: (name: string) => boolean = () => false): MiniMistake | null {
  const at = miniErrorAt(content);
  if (at === null) return null;
  const found = describe(content, at, isFunction);
  return { ...found, fix: checked(content, at, found.fix) };
}

function describe(content: string, at: number, isFunction: (name: string) => boolean): MiniMistake {
  const one = (i: number): Spot => ({ from: i, to: Math.min(content.length, i + 1) });
  const end = content.trimEnd().length;

  if (!content.trim()) {
    return { spot: { from: 0, to: content.length }, text: 'There is nothing between these quotes. Write a pattern, or `~` for silence.', fix: { label: 'Put ~ in', changes: [{ from: 0, to: content.length, insert: '~' }] } };
  }

  const call = /^\s*([a-z]\w*)\(([^()]*)\)\s*$/i.exec(content);
  if (call && isFunction(call[1])) {
    return { spot: { from: 0, to: content.length }, text: `\`${content.trim()}\` is code, and code goes without quotes. Quotes are for patterns.` };
  }
  if (call && call[2] === '') {
    return { spot: { from: 0, to: content.length }, text: `The brackets after \`${call[1]}\` are empty. \`${call[1]}(3,8)\` spreads 3 hits over 8 steps.`, fix: { label: `Change to ${call[1]}(3,8)`, changes: [{ from: content.indexOf('(') + 1, to: content.indexOf('(') + 1, insert: '3,8' }] } };
  }

  const b = brackets(content);
  if (b.stray !== undefined) {
    const c = content[b.stray];
    return { spot: one(b.stray), text: `This \`${c}\` closes nothing: there is no \`${OPEN[c]}\` before it.`, fix: remove(b.stray, b.stray + 1, `the ${c}`) };
  }
  if (b.wrong) {
    const { open, close } = b.wrong;
    const [o, c] = [content[open], content[close]];
    // "<[bd sd>" lacks a bracket; "[bd sd)" has the wrong one.
    const outer = b.unclosed.some((i) => content[i] === OPEN[c]);
    return outer
      ? { spot: one(open), text: `This \`${o}\` needs its \`${CLOSE[o]}\` before the \`${c}\`.`, fix: insert(close, CLOSE[o]) }
      : { spot: one(close), text: `This group opens with \`${o}\` but closes with \`${c}\`. Both ends have to match.`, fix: { label: `Change to ${CLOSE[o]}`, changes: [{ from: close, to: close + 1, insert: CLOSE[o] }] } };
  }
  if (b.unclosed.length) {
    const open = b.unclosed.at(-1)!;
    const o = content[open];
    // (3,8 ends where its numbers end; other groups most likely run to the end.
    const numbers = o === '(' ? /^\(\s*-?\w+\s*,\s*\w+(\s*,\s*-?\w+)?/.exec(content.slice(open)) : null;
    const where = numbers ? open + numbers[0].length : end;
    return { spot: one(open), text: `This \`${o}\` is never closed. It starts a group, ${JOBS[o]}, and needs a \`${CLOSE[o]}\` at the end.`, fix: insert(where, CLOSE[o]) };
  }

  const euclid = /\(\s*(\d+)\s+(\d+)(?:\s+(\d+))?\s*\)/.exec(content);
  if (euclid && at > euclid.index && at <= euclid.index + euclid[0].length) {
    const numbers = euclid.slice(1).filter(Boolean).join(',');
    return { spot: { from: euclid.index, to: euclid.index + euclid[0].length }, text: 'The numbers in ( ) need commas between them: hits, then steps.', fix: { label: `Change to (${numbers})`, changes: [{ from: euclid.index, to: euclid.index + euclid[0].length, insert: `(${numbers})` }] } };
  }
  const single = /\(\s*(\d+)\s*\)/.exec(content);
  if (single && at > single.index && at <= single.index + single[0].length) {
    return { spot: { from: single.index, to: single.index + single[0].length }, text: `( ) needs two numbers: how many hits, and over how many steps. \`(${single[1]},8)\` is ${single[1]} hits spread over 8.`, fix: insert(single.index + single[0].length - 1, ',8', `Change to (${single[1]},8)`) };
  }

  // What is just before the place where reading stopped?
  let before = at - 1;
  while (before >= 0 && /\s/.test(content[before])) before--;
  const prev = content[before];
  if (prev && '*/:'.includes(prev)) {
    const does = { '*': '`*` repeats a step, so it needs a number after it, like `hh*4`.', '/': '`/` slows a step down, so it needs a number after it, like `bd/2`.', ':': '`:` picks a variation, so it needs a number after it, like `bd:3`.' }[prev]!;
    return { spot: one(before), text: does, fix: remove(before, before + 1, `the ${prev}`) };
  }
  if (prev === ',') {
    return { spot: one(before), text: 'A `,` plays two patterns at the same time, but nothing comes after this one.', fix: remove(before, before + 1, 'the comma') };
  }

  const char = String.fromCodePoint(content.codePointAt(at) ?? 32);
  const spot = { from: at, to: Math.min(content.length, at + char.length) };
  if ('*/:!@?'.includes(char)) {
    return { spot, text: `\`${char}\` changes the step before it, and there is none here.`, fix: remove(at, at + 1, `the ${char}`) };
  }
  if (char === ',') return { spot, text: 'A `,` plays two patterns at the same time, but nothing comes before this one.', fix: remove(at, at + 1, 'the comma') };
  if (char === '♯' || char === '♭') {
    const plain = char === '♯' ? '#' : 'b';
    return { spot, text: `Patterns write ${char} as \`${plain}\`, like \`c${plain}3\`.`, fix: { label: `Change to ${plain}`, changes: [{ from: at, to: at + 1, insert: plain }] } };
  }
  if (at >= content.length) return { spot: { from: Math.max(0, end - 1), to: end }, text: 'This pattern stops too early. Something is missing at the end.' };
  return { spot, text: `\`${char}\` has no meaning inside a pattern. Steps are separated by spaces.`, fix: remove(spot.from, spot.to, char) };
}

/** `bd*4x`, `bd / sd`: these parse, but the thing after the operator isn't a number. */
export function badNumber(content: string): MiniMistake | null {
  const m = /([*/])\s*(\d*[A-Za-z_]\w*)/.exec(content);
  if (!m) return null;
  const from = m.index + m[0].length - m[2].length;
  const digits = /^\d+/.exec(m[2])?.[0];
  return {
    spot: { from, to: from + m[2].length },
    text: `\`${m[1]}\` ${m[1] === '*' ? 'repeats a step' : 'slows a step down'} and needs a plain number after it, but \`${m[2]}\` isn't one.`,
    fix: digits
      ? { label: `Change to ${digits}`, changes: [{ from, to: from + m[2].length, insert: digits }] }
      : { label: `Remove the ${m[1]}`, changes: [{ from: m.index, to: m.index + 1, insert: '' }] },
  };
}
