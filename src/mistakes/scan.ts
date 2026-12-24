import { parse } from 'acorn';

/*
 * Two ways of reading a program: acorn's tree when the code is whole, and a
 * forgiving scan of brackets and strings when it isn't.
 */

export type Node = { type: string; start: number; end: number; [key: string]: any };

export function parseCode(code: string): { ast: Node } | { error: SyntaxError & { pos: number } } {
  try {
    // The same settings Strudel's transpiler uses.
    return { ast: parse(code, { ecmaVersion: 2022, allowAwaitOutsideFunction: true }) as unknown as Node };
  } catch (e) {
    return { error: e as SyntaxError & { pos: number } };
  }
}

/** Every node, parents first. */
export function visit(node: Node, fn: (node: Node, parent: Node | null) => void, parent: Node | null = null) {
  fn(node, parent);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child === 'object' && typeof child.type === 'string') visit(child, fn, node);
    }
  }
}

/** The name a call or a property goes by: lpf in s("bd").lpf(200). Undefined for foo[1]. */
export function nameOf(node: Node | undefined): { name: string; start: number; end: number } | undefined {
  if (node?.type === 'CallExpression') return nameOf(node.callee);
  const id = node?.type === 'MemberExpression' && !node.computed ? node.property : node;
  return id?.type === 'Identifier' ? { name: id.name, start: id.start, end: id.end } : undefined;
}

/** What a chain starts from: s("bd") in s("bd").lpf(200).fast(2). */
export function rootOf(node: Node): Node {
  let at = node;
  for (;;) {
    const next = at.type === 'MemberExpression' ? at.object : at.type === 'CallExpression' && at.callee.type === 'MemberExpression' ? at.callee.object : null;
    if (!next) return at;
    at = next;
  }
}

/** The text of a string that Strudel reads as a pattern: "..." or `...`, not '...'. */
export function patternText(node: Node | undefined, code: string): { from: number; to: number; text: string } | null {
  if (!node) return null;
  const quoted = node.type === 'Literal' && typeof node.value === 'string' && code[node.start] === '"';
  const ticked = node.type === 'TemplateLiteral' && node.quasis.length === 1;
  if (!quoted && !ticked) return null;
  return { from: node.start + 1, to: node.end - 1, text: code.slice(node.start + 1, node.end - 1) };
}

export interface Scan {
  /** Brackets still open at the end, outermost first. */
  open: { at: number; char: string }[];
  /** The first closing bracket that fits nothing, and the one it was wrongly paired with, if any. */
  bad?: { at: number; open?: number };
  strings: { from: number; to: number }[];
  /** Position after the last thing that isn't a space or comment. */
  lastEnd: number;
}

const PAIR: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Brackets and strings of code that may be broken, up to `end`. */
export function scan(code: string, end = code.length): Scan {
  const out: Scan = { open: [], strings: [], lastEnd: 0 };
  let i = 0;
  while (i < end) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? end : nl;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close < 0 ? end : close + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c && (c === '`' || code[j] !== '\n')) j += code[j] === '\\' ? 2 : 1;
      out.strings.push({ from: i, to: Math.min(code.length, j + 1) });
      i = j + 1;
      out.lastEnd = Math.min(i, end);
      continue;
    }
    if ('([{'.includes(c)) out.open.push({ at: i, char: c });
    else if (PAIR[c]) {
      const top = out.open.at(-1);
      if (top?.char === PAIR[c]) out.open.pop();
      else out.bad ??= { at: i, open: top?.at };
    }
    if (!/\s/.test(c)) out.lastEnd = i + 1;
    i++;
  }
  return out;
}
