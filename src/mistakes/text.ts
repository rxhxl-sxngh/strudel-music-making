import { nameOf, visit, type Node } from './scan.ts';
import type { Change, Fix, Mistake, Spot } from './types.ts';

/*
 * Habits from other JavaScript that go wrong here, because Strudel turns every
 * "double quoted" and `backticked` text into a pattern before the code runs:
 * gluing texts together, filling in ${values}, and passing lists.
 */

const TAKES_STEPS = new Set(['s', 'sound', 'note', 'n', 'freq', 'chord', 'struct']);
const at = (n: Node): Spot => ({ from: n.start, to: n.end });

const isText = (n: Node | undefined) => n?.type === 'Literal' && typeof n.value === 'string';
const isDouble = (n: Node | undefined, code: string) => isText(n) && code[n!.start] === '"';

/** Every text in a chain of `+`, or null if this isn't one. */
function glued(n: Node): Node[] | null {
  if (n.type !== 'BinaryExpression' || n.operator !== '+') return null;
  return [n.left, n.right].flatMap((side: Node) => glued(side) ?? [side]);
}

/** All of these in the code. `stops` says whether it failed to run. */
export function plainText(code: string, ast: Node, stops: boolean): Mistake[] {
  const out: Mistake[] = [];
  const made = new Map<string, Node>();
  const uses = new Map<string, number>();
  visit(ast, (n, parent) => {
    if (n.type === 'VariableDeclarator' && n.id.name && n.init) made.set(n.id.name, n.init);
    else if (n.type === 'Identifier' && !(parent?.type === 'MemberExpression' && parent.property === n && !parent.computed)) uses.set(n.name, (uses.get(n.name) ?? 0) + 1);
  });
  const say = (spot: Spot, text: string, fixes: Fix[]) => out.push({ kind: 'text', stops, spots: [spot], text, fixes });
  const valueOf = (n: Node): Node => (n.type === 'Identifier' && made.get(n.name)) || n;
  const single = (n: Node): Change[] => [{ from: n.start, to: n.start + 1, insert: "'" }, { from: n.end - 1, to: n.end, insert: "'" }];

  /** Puts these texts in single quotes, also where a variable holds one. Null if something else needs that variable as a pattern. */
  const asText = (parts: Node[]): Change[] | null => {
    const changes = new Map<number, Change[]>();
    for (const part of parts) {
      const value = valueOf(part);
      if (!isDouble(value, code)) continue;
      // Its declaration is one use, this is the other.
      if (value !== part && uses.get(part.name)! > 2) return null;
      if (value.value.includes("'")) return null;
      changes.set(value.start, single(value));
    }
    return [...changes.values()].flat();
  };
  const sorted = (changes: Change[]) => changes.sort((a, b) => a.from - b.from || a.to - b.to);

  /** note(notes.join(" ")), s(["bd", "sd"]) */
  const list = (arg: Node): { whole: Node; items: Node } | null => {
    const joined = arg.type === 'CallExpression' && arg.callee.type === 'MemberExpression' && nameOf(arg)?.name === 'join';
    const items = joined ? arg.callee.object : arg;
    const value = valueOf(items);
    if (value.type !== 'ArrayExpression' || value.elements.length < 2) return null;
    const kind = (e: Node | null) => (e?.type === 'Literal' ? typeof e.value : '');
    const same = value.elements.every((e: Node | null) => kind(e) === kind(value.elements[0]) && /string|number/.test(kind(e)));
    return same ? { whole: arg, items } : null;
  };

  visit(ast, (n) => {
    if (n.type !== 'CallExpression' || !TAKES_STEPS.has(nameOf(n)?.name ?? '')) return;
    const name = nameOf(n)!.name;
    for (const arg of n.arguments as Node[]) {
      const found = list(arg);
      if (found) {
        const inside = found.items.type === 'ArrayExpression' ? code.slice(found.items.start + 1, found.items.end - 1).trim() : `...${code.slice(found.items.start, found.items.end)}`;
        const insert = `seq(${inside.replace(/,$/, '')})`;
        say(at(arg), `\`${name}\` can't play a JavaScript list. \`seq(...)\` turns one into a pattern, with its items one after another in a bar.`, [{ label: `Change to ${insert.length > 30 ? 'seq(...)' : insert}`, changes: [{ ...at(arg), insert }] }]);
        continue;
      }
      const parts = glued(arg);
      if (parts?.some((p) => isDouble(valueOf(p), code))) {
        const changes = asText(parts);
        say(at(arg), 'Double quotes make a pattern, and `+` can\'t glue patterns together. Glue plain text, in single quotes, and let `mini(...)` turn the result into a pattern.', changes ? [{ label: 'Use mini(...)', changes: sorted([...changes, { from: arg.start, to: arg.start, insert: 'mini(' }, { from: arg.end, to: arg.end, insert: ')' }]) }] : []);
      } else if (arg.type === 'TemplateLiteral' && arg.expressions.length) {
        const pieces: string[] = [];
        arg.quasis.forEach((q: Node, i: number) => {
          // Two values next to each other need a text between them, or + might add them up.
          if (q.value.raw || (!i && !arg.quasis[1].value.raw)) pieces.push(`'${q.value.raw.replace(/\s*\n\s*/g, ' ').replace(/'/g, "\\'")}'`);
          const e = arg.expressions[i] as Node | undefined;
          if (e) pieces.push(/^(Identifier|Literal|MemberExpression|CallExpression)$/.test(e.type) ? code.slice(e.start, e.end) : `(${code.slice(e.start, e.end)})`);
        });
        const changes = asText(arg.expressions);
        say(at(arg), 'Text in backticks is read as a pattern here, so `${...}` isn\'t filled in. Glue plain text together with `+`, and let `mini(...)` turn it into a pattern.', changes ? [{ label: 'Use mini(...)', changes: sorted([...changes, { ...at(arg), insert: `mini(${pieces.join(' + ')})` }]) }] : []);
      }
    }
  });
  return out;
}
