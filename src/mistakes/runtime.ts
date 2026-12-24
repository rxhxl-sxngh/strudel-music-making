import { closest, COMMON_GLOBALS, COMMON_METHODS, isNoteName, METHOD_WORDS, orList, PART_TITLES, TEMPO_WORDS } from './names.ts';
import { badNumber, explainMini, type MiniMistake } from './mini.ts';
import { nameOf, parseCode, patternText, visit, type Node } from './scan.ts';
import { plainText } from './text.ts';
import { explainSyntax } from './syntax.ts';
import type { Fix, Known, Mistake, Spot } from './types.ts';

/** Says in plain words why Strudel couldn't run the code. */
export function explainError(code: string, error: unknown, known: Known): Mistake {
  const message = String((error as Error)?.message ?? error);
  const syntax = explainSyntax(code, known);
  if (syntax) return syntax;
  const parsed = parseCode(code);
  const found = 'ast' in parsed ? (plainText(code, parsed.ast, true)[0] ?? explainPatterns(code, parsed.ast, known) ?? explainNames(code, parsed.ast, message, known)) : null;
  return found ?? { kind: 'error', stops: true, spots: [], text: `Strudel couldn't run this. It says: ${message.replace(/^\[\w+\]\s*/, '').slice(0, 160)}`, fixes: [] };
}

/** Whether the code still can't be read, brackets, quotes and patterns included. */
export function stillBroken(code: string, known: Known): boolean {
  const parsed = parseCode(code);
  return 'error' in parsed || explainPatterns(code, parsed.ast, known) !== null;
}

const stops = (kind: string, spots: Spot[], text: string, fixes: Fix[] = []): Mistake => ({ kind, stops: true, spots, text, fixes });

function shifted(m: MiniMistake, by: number): Mistake {
  const move = <T extends Spot>(s: T): T => ({ ...s, from: s.from + by, to: s.to + by });
  // An empty string has no letters to mark, so mark its quotes.
  const spot = m.spot.to > m.spot.from ? move(m.spot) : { from: by - 1, to: by + 1 };
  return stops('mini', [spot], m.text, m.fix ? [{ ...m.fix, changes: m.fix.changes.map(move) }] : []);
}

/** samples("github:me/drums"): an address, not a pattern. */
function address(node: Node, parent: Node | null, text: string): Mistake | null {
  if (parent?.type !== 'CallExpression' || !/^(samples|aliasBank|tables|midimaps|loadCsound)$/.test(nameOf(parent)?.name ?? '')) return null;
  return stops('quotes', [{ from: node.start, to: node.end }], 'An address goes in single quotes. In double quotes it is read as a pattern.', [
    { label: 'Use single quotes', changes: [{ from: node.start, to: node.end, insert: `'${text}'` }] },
  ]);
}

/** The first "quoted pattern" that can't be read. */
function explainPatterns(code: string, ast: Node, known: Known): Mistake | null {
  let found: Mistake | null = null;
  const isFunction = (name: string) => !known.hasSound(name) && known.isMethod(name);
  visit(ast, (node, parent) => {
    if (found || parent?.type === 'TaggedTemplateExpression') return;
    const str = patternText(node, code);
    const mistake = str && explainMini(str.text, isFunction);
    if (!mistake) return;
    found = address(node, parent, str.text) ?? shifted(mistake, str.from);
    // every(4, "fast(2)")
    const call = /^\s*(\w+)\(.*\)\s*$/.exec(str.text);
    if (call && isFunction(call[1])) found.fixes = [{ label: 'Make it a function', changes: [{ from: node.start, to: node.end, insert: `x => x.${str.text.trim()}` }] }];
  });
  return found;
}

/** Suggestions for a function name that doesn't exist. */
function meant(name: string, known: Known, method: boolean): string[] {
  const word = METHOD_WORDS[name.toLowerCase()];
  if (word) return [word];
  const same = (method ? known.methods() : known.globals()).filter((m) => m.toLowerCase() === name.toLowerCase());
  return same.length ? same.slice(0, 1) : closest(name, [...(method ? COMMON_METHODS : COMMON_GLOBALS), ...(method ? known.methods() : known.globals())], 2);
}

function explainNames(code: string, ast: Node, message: string, known: Known): Mistake | null {
  // Chrome and Firefox: "bd is not defined". Safari: "Can't find variable: bd".
  const missing = /^(?:Can't find variable: )?([\w$]+)(?: is not defined)?$/.exec(message)?.[1];
  if (missing) return explainMissing(code, ast, missing, known);

  const calls = /^(.*?)([\w$]+) is not a function/s.exec(message);
  if (calls) return explainNotFunction(code, ast, calls[2], known);

  const inputs = /\.([\w$]+)\(\) expects (\d+) inputs? but got (\d+)/.exec(message);
  if (inputs) {
    const [, name, want, got] = inputs;
    const node = find(ast, (n) => n.type === 'CallExpression' && nameOf(n)?.name === name && n.arguments.length === Number(got));
    return stops('inputs', node ? [nameOf(node)!].map(({ start, end }) => ({ from: start, to: end })) : [], `\`${name}\` needs ${want} values with a comma between them, and it got ${got}.`);
  }
  if (message === 'Invalid argument') {
    let found: Mistake | null = null;
    visit(ast, (node, parent) => {
      const str = found ? null : patternText(node, code);
      const bad = str && badNumber(str.text);
      if (bad) found = address(node, parent, str.text) ?? shifted(bad, str.from);
    });
    return found;
  }
  return null;
}

function find(ast: Node, test: (n: Node, parent: Node | null) => boolean): Node | undefined {
  let found: Node | undefined;
  visit(ast, (n, parent) => void (!found && test(n, parent) && (found = n)));
  return found;
}

function explainMissing(code: string, ast: Node, name: string, known: Known): Mistake {
  let where: Node | undefined;
  let parent: Node | null = null;
  visit(ast, (n, p) => {
    if (where || n.type !== 'Identifier' || n.name !== name) return;
    if ((p?.type === 'MemberExpression' && p.property === n && !p.computed) || p?.type === 'LabeledStatement') return;
    if (p?.type === 'Property' && p.key === n && !p.shorthand) return;
    [where, parent] = [n, p];
  });
  if (!where) return stops('name', [], `There is no \`${name}\` in Strudel, and this code doesn't make one.`);
  const { start: from, end: to } = where;
  const spot = [{ from, to }];
  const up = parent as Node | null;

  if (name === '$') {
    const mark = /^\s*[;.,]?\s*/.exec(code.slice(to))![0];
    return stops('name', spot, 'A layer starts with `$:`, with a colon.', [{ label: 'Change to $:', changes: [{ from: to, to: to + mark.length, insert: ': ' }] }]);
  }
  if (up?.type === 'AssignmentExpression' && up.left === where) {
    const equals = code.indexOf('=', to);
    return stops('name', spot, `To name a layer, use a colon: \`${name}: ...\`. To keep something for later, put \`const\` in front.`, [
      { label: `Change to ${name}:`, changes: [{ from: to, to: equals + 1, insert: ':' }] },
      { label: 'Add const', changes: [{ from, to: from, insert: 'const ' }] },
    ]);
  }
  if (TEMPO_WORDS.has(name.toLowerCase())) {
    const call = up?.type === 'CallExpression' && up.callee === where ? up : undefined;
    const bpm = call && code.slice(call.start, call.end).match(/\d+(\.\d+)?/)?.[0];
    return stops('name', spot, 'Tempo is set in bars per minute. With four beats in a bar, that is the BPM divided by 4.', call ? [{ label: `Change to setcpm(${bpm ?? 120}/4)`, changes: [{ from: call.start, to: call.end, insert: `setcpm(${bpm ?? 120}/4)` }] }] : []);
  }

  const inCall = up?.type === 'CallExpression' && up.arguments.includes(where);
  const called = up?.type === 'CallExpression' && up.callee === where;
  if (inCall && (known.hasSound(name) || isNoteName(name) || known.isChord(name))) {
    const what = known.hasSound(name) ? `a sound${PART_TITLES[name] ? ` (${PART_TITLES[name]})` : ''}` : isNoteName(name) ? 'a note' : 'a chord';
    return stops('quotes', spot, `\`${name}\` is ${what}, and names like that go in double quotes. Without them, JavaScript looks for a variable called ${name}.`, [{ label: `Change to "${name}"`, changes: [{ from, to, insert: `"${name}"` }] }]);
  }
  const names = meant(name, known, false).filter((n) => known.isGlobal(n) || !called);
  if (names.length) {
    return stops('name', spot, `Strudel has nothing called \`${name}\`. Did you mean ${orList(names)}?`, names.map((n) => ({ label: `Change to ${n}`, changes: [{ from, to, insert: n }] })));
  }
  const parentCall = up && nameOf(up)?.name;
  if (inCall && parentCall && ['s', 'sound', 'note', 'n', 'chord', 'bank', 'scale', 'struct', 'mask'].includes(parentCall)) {
    return stops('quotes', spot, `What you give \`${parentCall}\` goes in double quotes.`, [{ label: `Change to "${name}"`, changes: [{ from, to, insert: `"${name}"` }] }]);
  }
  return stops('name', spot, `Strudel has nothing called \`${name}\`, and this code doesn't make one either.`);
}

const TAKES_NOTHING = new Set(['rev', 'palindrome', 'voicing', 'degrade', 'brak', 'press']);

/** `s("bd").rev`: the function is named but never called. */
export function notCalled(expression: Node, known: Known): { name: string; at: Spot; fixes: Fix[]; text: string } | null {
  if (expression.type !== 'MemberExpression') return null;
  const id = nameOf(expression);
  if (!id || !known.isMethod(id.name) || /^[dpq]\d$/.test(id.name)) return null;
  const alone = TAKES_NOTHING.has(id.name);
  return {
    name: id.name,
    at: { from: id.start, to: id.end },
    text: alone ? `\`${id.name}\` only happens when it has round brackets after it: \`.${id.name}()\`.` : `\`${id.name}\` needs round brackets with a value in them, like \`.${id.name}(${EXAMPLES[id.name] ?? '1'})\`.`,
    fixes: [{ label: alone ? `Change to ${id.name}()` : `Change to ${id.name}(${EXAMPLES[id.name] ?? '1'})`, changes: [{ from: id.end, to: id.end, insert: alone ? '()' : `(${EXAMPLES[id.name] ?? '1'})` }] }],
  };
}

const EXAMPLES: Record<string, string> = { lpf: '800', hpf: '300', gain: '.8', room: '.5', delay: '.5', fast: '2', slow: '2', s: '"sawtooth"', sound: '"sawtooth"', pan: '.5', decay: '.2', sustain: '0' };

function explainNotFunction(code: string, ast: Node, name: string, known: Known): Mistake | null {
  if (name === 'p') {
    // Strudel turns `drums: x` into `x.p("drums")`, so this is a layer that isn't a pattern.
    for (const layer of ast.body as Node[]) {
      if (layer.type !== 'LabeledStatement') continue;
      const body = layer.body.expression as Node | undefined;
      const uncalled = body && notCalled(body, known);
      if (uncalled) return stops('call', [uncalled.at], uncalled.text, uncalled.fixes);
      if (body && (body.type === 'Literal' && !patternText(body, code) || body.type.endsWith('FunctionExpression') || body.type === 'ObjectExpression' || body.type === 'ArrayExpression')) {
        return stops('layer', [{ from: body.start, to: body.end }], 'A layer has to be a pattern, something that makes sound events, like `s("bd*4")`.');
      }
    }
    return null;
  }
  const isCallee = (n: Node) => n.type === 'CallExpression' && nameOf(n.callee)?.name === name;
  const hidden = find(ast, (n) => n.type === 'VariableDeclarator' && n.id.name === name);
  if (hidden && known.isGlobal(name)) {
    return stops('name', [{ from: hidden.id.start, to: hidden.id.end }], `You named something \`${name}\`, which hides Strudel's own \`${name}\`. Pick another name.`);
  }
  const call = find(ast, (n) => isCallee(n) && !(n.callee.type === 'MemberExpression' && known.isMethod(name)));
  if (!call) return null;
  const { start: from, end: to } = nameOf(call.callee)!;
  const method = call.callee.type === 'MemberExpression';
  const names = meant(name, known, method);
  if (!names.length) return stops('name', [{ from, to }], `Strudel has no \`${method ? '.' : ''}${name}()\`, and nothing with a similar name either.`);
  return stops('name', [{ from, to }], `Strudel has no \`${method ? '.' : ''}${name}()\`. Did you mean ${orList(names)}?`, names.map((n) => ({ label: `Change to ${n}`, changes: [{ from, to, insert: n }] })));
}

