import { parse } from 'acorn';
import type { Range } from './variables.ts';

/*
 * Finds the parts of songs written the way programs are: sections in variables
 * put together by arrange(), lists filled in a loop, stack(...list), a label or
 * .p() inside a for loop. It only reads the code. What a loop makes is one part
 * here, marked `copies`; how many there are shows when the code runs (LayerPanel).
 */

type Node = any;

export interface FoundPart {
  /** The code that makes its sound: what its variable holds, or the expression itself. */
  own: Range;
  /** Every expression in the code that evaluates to this part. */
  sites: Range[];
  /** Its variable, or the function that makes it. */
  variable?: string;
  /** Runs in a loop, so it can be several layers. */
  copies: boolean;
  /** Evaluates to a whole list of layers. */
  list: boolean;
  /** For copies made by .map() over variables: their names, in order. */
  copyNames?: string[];
  /** A label or the name given to .p(), for parts registered inside a loop or by .p(). */
  label?: string;
  /** Offset of the statement at the top of the code that it is in. */
  statement?: number;
  /** Offsets of the sections it plays in, when the song is made of sections. */
  sections: number[];
}

export interface Structure {
  kind: 'arranged' | 'stack';
  parts: FoundPart[];
}

let lastParsed: { code: string; program: Node | null } | undefined;

/** The code's syntax tree, or null while it doesn't parse. Not to be changed. */
export function programOf(code: string): Node | null {
  if (lastParsed?.code !== code) {
    let program: Node | null = null;
    try {
      program = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true });
    } catch {
      // Half-typed code; there is nothing to say about it yet.
    }
    lastParsed = { code, program };
  }
  return lastParsed.program;
}

/** The outermost expression that lies inside [start, end). */
export function expressionIn(body: Node, start: number, end: number): Node | null {
  if (!body || typeof body !== 'object') return null;
  if (Array.isArray(body)) {
    for (const n of body) {
      const hit = expressionIn(n, start, end);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof body.type !== 'string' || body.end <= start || body.start >= end) return null;
  if (body.start >= start && body.end <= end) return body.type === 'ExpressionStatement' ? body.expression : body;
  for (const k in body) {
    const hit = k === 'type' ? null : expressionIn(body[k], start, end);
    if (hit) return hit;
  }
  return null;
}

const isFunction = (n: Node) => /Function/.test(n?.type ?? '');
const isText = (n: Node) => n?.type === 'Literal' || n?.type === 'TemplateLiteral';
const isCallOf = (n: Node, method: string) => n?.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.name === method;
const rangeOf = (n: Node): Range => [n.start, n.end];
const PICKS = /^(pick|inhabit|squeeze)/;
/** List methods that keep every item what it was. */
const SAME_ITEMS = new Set(['filter', 'slice', 'reverse', 'toReversed', 'sort', 'toSorted']);

/** What a function gives back, if that is one expression. */
function resultOf(fn: Node): Node | null {
  if (!isFunction(fn)) return null;
  if (fn.body.type !== 'BlockStatement') return fn.body;
  const last = fn.body.body.at(-1);
  return last?.type === 'ReturnStatement' ? last.argument : null;
}

interface Item {
  node: Node;
  copies: boolean;
  list: boolean;
  copyNames?: string[];
}

/** What an expression comes down to once variables, functions and chained calls are looked through. */
type Core = { type: 'sections'; values: { at: number; node: Node }[] } | { type: 'stack'; items: Item[]; /** Written as `drums.stack(bass)`. */ chained?: boolean } | { type: 'unknown' } | { type: 'sound'; node: Node };

const one = (node: Node): Item => ({ node, copies: false, list: false });

export class CodeReader {
  /** What the variables and functions at the top of the code hold. */
  private vars = new Map<string, Node>();
  /** `name = ...` after the variable was made. */
  private assigned = new Map<string, Item[]>();
  /** What is put into a list with push() or `list[i] = ...`. */
  private pushed = new Map<string, Item[]>();
  private registered: FoundPart[] = [];
  private code: string;
  private program: Node;

  constructor(code: string, program: Node) {
    this.code = code;
    this.program = program;
    for (const st of program.body) {
      if (st.type === 'FunctionDeclaration') this.vars.set(st.id.name, st);
      if (st.type !== 'VariableDeclaration') continue;
      for (const d of st.declarations) if (d.id.type === 'Identifier' && d.init) this.vars.set(d.id.name, d.init);
    }
    for (const st of program.body) this.survey(st, false, st, st);
  }

  /** Labels inside loops, and patterns named with .p(). */
  get registrations(): FoundPart[] {
    return this.registered;
  }

  /** Expressions of labels at the top of the code. Null for a label on something else, such as a loop. */
  labelled(at: number): Node | null | undefined {
    const st = this.program.body.find((s: Node) => s.type === 'LabeledStatement' && s.start <= at && at < s.end);
    return st && (st.body.type === 'ExpressionStatement' ? st.body.expression : null);
  }

  /** The expression that plays when the code has no labels. */
  get last(): Node | null {
    const st = this.program.body.at(-1);
    return st?.type === 'ExpressionStatement' ? st.expression : null;
  }

  private survey(node: Node, repeats: boolean, top: Node, parent: Node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((n) => this.survey(n, repeats, top, parent));
    if (typeof node.type !== 'string') return;
    const note = (map: Map<string, Item[]>, name: string, value: Node) => {
      const item = { ...one(value), copies: repeats };
      if (map.has(name)) map.get(name)!.push(item);
      else map.set(name, [item]);
    };
    if (node.type === 'LabeledStatement' && node.body.type === 'ExpressionStatement') {
      if (node !== top) this.register(node.body.expression, node.label.name, repeats, top);
      // A .p() inside it belongs to the label.
      return;
    }
    if (isCallOf(node, 'p') && node.arguments.length === 1) {
      const [id] = node.arguments;
      this.register(node.callee.object, id.type === 'Literal' ? String(id.value) : '$', repeats, top);
    } else if (isCallOf(node, 'push') && node.callee.object.type === 'Identifier') {
      for (const a of node.arguments) {
        if (a.type === 'SpreadElement') for (const item of this.itemsOf(a.argument)) note(this.pushed, node.callee.object.name, item.node);
        else note(this.pushed, node.callee.object.name, a);
      }
    } else if (node.type === 'AssignmentExpression' && node.operator === '=') {
      const { left, right } = node;
      if (left.type === 'Identifier') note(this.assigned, left.name, right);
      else if (left.type === 'MemberExpression' && left.computed && left.object.type === 'Identifier') note(this.pushed, left.object.name, right);
    }
    const inside = repeats || isFunction(node) || /^(For|While|DoWhile)/.test(node.type);
    for (const k in node) if (k !== 'type') this.survey(node[k], inside, top, node);
  }

  private register(node: Node, label: string, repeats: boolean, top: Node) {
    // Under one name, only the last pattern of a loop is kept.
    const copies = repeats && /^S?\$$/.test(label);
    this.registered.push({ own: rangeOf(node), sites: [rangeOf(node)], copies, list: false, label, statement: top.start, sections: [] });
  }

  // ---- looking through variables, functions and chains

  private core(node: Node, seen = new Set<string>()): Core {
    for (;;) {
      if (node?.type === 'AwaitExpression') node = node.argument;
      else if (node?.type === 'Identifier') {
        const value = this.vars.get(node.name);
        if (seen.has(node.name)) return { type: 'unknown' };
        const built = this.builtUp(node.name);
        if (built) return { type: 'stack', items: built };
        if (!value || isFunction(value)) return { type: 'sound', node };
        seen.add(node.name);
        node = value;
      } else if (node?.type !== 'CallExpression') return { type: 'sound', node };
      else if (node.callee.type === 'Identifier') {
        const { name } = node.callee;
        const args: Node[] = node.arguments;
        if (name === 'stack') return { type: 'stack', items: args.flatMap((a) => (a.type === 'SpreadElement' ? this.itemsOf(a.argument) : one(a))) };
        if (name === 'arrange' || name === 'cat' || name === 'slowcat') {
          const values = args.map((a) => ({ at: a.start, node: name !== 'arrange' ? a : a.type === 'ArrayExpression' ? a.elements[1] : null }));
          return values.some((v) => !v.node || v.node.type === 'SpreadElement') ? { type: 'unknown' } : { type: 'sections', values };
        }
        const result = resultOf(this.vars.get(name));
        if (!result || seen.has(name)) return { type: 'sound', node };
        seen.add(name);
        node = result;
      } else if (node.callee.type === 'MemberExpression') {
        const { object, property } = node.callee;
        if (property.name === 'stack') return { type: 'stack', chained: true, items: [object, ...node.arguments].flatMap((a: Node) => (a.type === 'SpreadElement' ? this.itemsOf(a.argument) : one(a))) };
        if (PICKS.test(property.name)) {
          const values = this.table(node.arguments[0]);
          if (values) return { type: 'sections', values };
        }
        node = object;
      } else return { type: 'sound', node };
    }
  }

  /** The things a pick() chooses from. */
  private table(node: Node): { at: number; node: Node }[] | null {
    if (node?.type === 'Identifier') node = this.vars.get(node.name);
    if (node?.type === 'ArrayExpression') return node.elements.every((e: Node) => e && e.type !== 'SpreadElement') ? node.elements.map((e: Node) => ({ at: e.start, node: e })) : null;
    if (node?.type !== 'ObjectExpression' || node.properties.some((p: Node) => p.type !== 'Property')) return null;
    return node.properties.map((p: Node) => ({ at: p.start, node: p.value }));
  }

  /** Whether what plays is a variable that parts were added to one by one. */
  isPiledUp(root: Node): boolean {
    const name = this.rootOf(root);
    return name !== undefined && this.builtUp(name) !== null;
  }

  /** `song = stack(song, more)`: what a variable was piled up from, or null if it wasn't. */
  private builtUp(name: string): Item[] | null {
    const isSelf = (n: Node) => this.rootOf(n) === name;
    let piled = false;
    const added = (this.assigned.get(name) ?? []).flatMap(({ node, copies }) => {
      if (isCallOf(node, 'stack') || (node.type === 'CallExpression' && node.callee.name === 'stack')) {
        const all: Node[] = [...(node.callee.object ? [node.callee.object] : []), ...node.arguments];
        if (all.some(isSelf)) {
          piled = true;
          return all.filter((a) => !isSelf(a) && a.type !== 'SpreadElement').map((a) => ({ ...one(a), copies }));
        }
      }
      return isSelf(node) ? [] : [{ ...one(node), copies }];
    });
    if (!piled) return null;
    const first = this.vars.get(name);
    return [...(first ? [one(first)] : []), ...added];
  }

  /** The variable at the start of a chain: `drums` in `drums.fast(2)`, `beat` in `beat("bd").gain(.5)`. */
  private rootOf(node: Node): string | undefined {
    while (node?.type === 'CallExpression') node = node.callee.type === 'MemberExpression' ? node.callee.object : node.callee;
    return node?.type === 'Identifier' ? node.name : undefined;
  }

  /** What is in a list, as far as the code says; one item that stands for all of it otherwise. */
  private itemsOf(node: Node, seen = new Set<string>()): Item[] {
    const whole = [{ node, copies: true, list: true }];
    if (node.type === 'ArrayExpression') return node.elements.flatMap((e: Node) => (!e ? [] : e.type === 'SpreadElement' ? this.itemsOf(e.argument, seen) : one(e)));
    if (node.type === 'Identifier') {
      const value = this.vars.get(node.name);
      if (!value || isFunction(value) || seen.has(node.name)) return whole;
      const items = this.itemsOf(value, new Set(seen).add(node.name));
      const pushed = this.pushed.get(node.name) ?? [];
      // A list that starts out as `Array(4)` says nothing about what is put in it.
      return pushed.length ? [...items.filter((i) => !i.list), ...pushed] : items;
    }
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return whole;
    const { object, property } = node.callee;
    const isFrom = property.name === 'from' && object.name === 'Array';
    const fn = property.name === 'map' ? node.arguments[0] : isFrom ? node.arguments[1] : null;
    if (fn) {
      const result = resultOf(fn.type === 'Identifier' ? this.vars.get(fn.name) : fn);
      if (!result) return whole;
      const from = property.name === 'map' ? this.itemsOf(object, seen) : [];
      const names = from.map((i) => (!i.copies && i.node.type === 'Identifier' ? i.node.name : ''));
      return [{ node: result, copies: true, list: false, copyNames: names.length && names.every(Boolean) ? names : undefined }];
    }
    if (property.name === 'values' && object.name === 'Object') {
      const values = this.table(node.arguments[0]);
      return values ? values.map((v) => one(v.node)) : whole;
    }
    return SAME_ITEMS.has(property.name) ? this.itemsOf(object, seen) : whole;
  }

  // ---- parts

  /** The parts of a song that is one expression, or null when they can't be told apart. */
  read(root: Node): Structure | null {
    const core = this.core(root);
    if ((core.type !== 'stack' || core.chained) && core.type !== 'sections') return null;
    const direct = core.type === 'sections' ? new Set(core.values.map((v) => this.rootOf(v.node)).filter((n) => n !== undefined)) : new Set<string>();
    const found = new Map<string, FoundPart>();
    let clear = true;

    const leaf = (item: Item, at: number | null, times: Map<string, number>) => {
      const { node } = item;
      if ((node.type === 'Identifier' && node.name === 'silence') || (isText(node) && /^\s*[~-]?\s*$/.test(String(node.value ?? '')))) return;
      const { variable, own } = this.originOf(node);
      // stack("c", "e").note(): the strings aren't parts, what is done with them is one part.
      if (isText(own)) return void (clear = false);
      const what = item.copies || !variable ? `code:${this.code.slice(node.start, node.end).replace(/\s+/g, '')}` : `var:${variable}`;
      // The same variable twice at once is two parts.
      const nth = times.get(what) ?? 0;
      times.set(what, nth + 1);
      const key = nth ? `${what}#${nth}` : what;
      let part = found.get(key);
      if (!part) {
        const definition = item.copies || nth ? node : own;
        part = { own: rangeOf(definition), sites: [], variable, copies: item.copies, list: item.list, copyNames: item.copyNames, sections: [] };
        found.set(key, part);
      }
      if (!part.sites.some(([start]) => start === node.start)) part.sites.push(rangeOf(node));
      if (at !== null && !part.sections.includes(at)) part.sections.push(at);
    };
    const visit = (item: Item, at: number | null, times: Map<string, number>, depth: number) => {
      const inner = item.copies || depth > 8 ? null : this.core(item.node);
      const name = this.rootOf(item.node);
      const isGroup =
        inner?.type === 'stack' &&
        (at !== null || depth > 0) &&
        ((name !== undefined && direct.has(name)) || inner.items.some((i) => i.copies || this.originOf(i.node).variable !== undefined));
      if (isGroup) for (const i of inner.items) visit(i, at, times, depth + 1);
      else leaf(item, at, times);
    };
    const section = (node: Node, at: number, depth: number) => {
      const inner = this.core(node);
      if (inner.type === 'unknown') clear = false;
      else if (inner.type === 'sections' && depth < 8) for (const v of inner.values) section(v.node, at, depth + 1);
      else {
        const times = new Map<string, number>();
        if (inner.type === 'stack') for (const i of inner.items) visit(i, at, times, 1);
        else leaf(one(node), at, times);
      }
    };

    if (core.type === 'stack') {
      const times = new Map<string, number>();
      for (const i of core.items) visit(i, null, times, 0);
    } else for (const v of core.values) section(v.node, v.at, 0);

    const parts = [...found.values()];
    if (!clear || !parts.length) return null;
    // A single unnamed part that takes turns with itself is better described as one song.
    if (parts.length === 1 && !parts[0].variable && !parts[0].copies) return null;
    return { kind: core.type === 'sections' ? 'arranged' : 'stack', parts };
  }

  /** Whether the sections of a song hold several parts at once, rather than one part's variations. */
  hasStacks(root: Node): boolean {
    const core = this.core(root);
    return core.type === 'stack' || (core.type === 'sections' && core.values.some((v) => this.core(v.node).type === 'stack'));
  }

  /** The variable or function an expression starts from, if that makes the sound, and the code behind it. */
  private originOf(node: Node): { variable?: string; own: Node } {
    const variable = this.rootOf(node);
    const value = variable !== undefined ? this.vars.get(variable) : undefined;
    if (!value) return { own: node };
    const own = isFunction(value) ? resultOf(value) : value;
    if (!own) return { variable, own: node };
    // `riff.note()` with `const riff = "0 2 4"`: the text is an ingredient, not a part.
    if (isText(own)) return { own: node.type === 'Identifier' ? own : node };
    return { variable, own };
  }
}
