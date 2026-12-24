import { cardFor } from './cards.ts';

/** A piece of the code that has a concept card. */
export interface Spot {
  from: number;
  to: number;
  /** Id of the card. */
  card: string;
  /** Mini-notation symbol inside a string, rather than a function name. */
  symbol: boolean;
  /** For the label of a layer: where its expression starts. It opens help with the layer instead of a card. */
  layer?: number;
}

// Comments and strings, in one pass so that quotes in comments and slashes in strings don't confuse it.
const OPAQUE = /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?/g;
/** Values that are useful without being called, as in `gain(sine)` or `jux(rev)`. */
const BARE = new Set(['sine', 'cosine', 'saw', 'isaw', 'tri', 'square', 'rand', 'perlin', 'silence', 'rev', 'palindrome', 'degrade']);
const PAIRS: Record<string, string> = { '[': '[]', ']': '[]', '<': '<>', '>': '<>', '{': '{}', '}': '{}', '(': '()', ')': '()' };
const EDGE = /[\s[\]<>{},"`]/;

/** Every function name and mini-notation symbol in the code that has a card, in order. */
export function findSpots(code: string): Spot[] {
  const spots: Spot[] = [];
  const add = (from: number, to: number, name: string, symbol: boolean) => {
    const card = cardFor(name);
    if (card) spots.push({ from, to, card: card.id, symbol });
  };

  const plain = code.replace(OPAQUE, (chunk, at: number) => {
    if (chunk[0] === '"' || chunk[0] === '`') miniSymbols(chunk, at, add);
    return ' '.repeat(chunk.length);
  });
  for (const m of plain.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const name = m[0];
    const end = m.index + name.length;
    const called = /^\s*\(/.test(plain.slice(end, end + 20));
    const labelOrKey = /^\s*:/.test(plain.slice(end, end + 20));
    if (called || (BARE.has(name) && !labelOrKey)) add(m.index, end, name, false);
  }
  return spots.sort((a, b) => a.from - b.from);
}

function miniSymbols(quoted: string, at: number, add: (from: number, to: number, name: string, symbol: boolean) => void) {
  let parens = 0;
  for (let i = 1; i < quoted.length; i++) {
    const c = quoted[i];
    if (c === '(') parens++;
    let name: string | undefined = PAIRS[c];
    if ('*/~!@?:'.includes(c)) name = c;
    // The commas of a Euclidean rhythm, as in bd(3,8), separate arguments, not layers.
    if (c === ',') name = parens > 0 ? '()' : ',';
    // A dash is a rest only on its own; otherwise it is part of a number or a name.
    if (c === '-' && EDGE.test(quoted[i - 1]) && EDGE.test(quoted[i + 1] ?? ' ')) name = '-';
    if (c === ')') parens = Math.max(0, parens - 1);
    if (name) add(at + i, at + i + 1, name, true);
  }
}

export function spotAt(spots: Spot[], pos: number): Spot | undefined {
  return spots.find((s) => s.from <= pos && pos < s.to) ?? spots.find((s) => s.to === pos);
}
