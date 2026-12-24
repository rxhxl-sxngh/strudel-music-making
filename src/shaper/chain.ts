import { parse, parseExpressionAt, type CallExpression, type Expression, type Node, type SpreadElement } from 'acorn';
import { parseLayers } from '../layers/parseLayers.ts';
import { findNumbers, formatLike, specOf, tidy, type ScrubSpec } from '../scrub/numbers.ts';

/*
 * Reads how one layer's sound is shaped out of its code, and writes changes back.
 *
 * A layer is a chain of calls, `note("c e").s("sawtooth").lpf(600)`. Each call
 * that sets a sound control is found with its numbers, so a change replaces
 * just those characters, or adds a call where a person would have put it.
 * Pure functions: the code is the only state.
 */

/** Every control the shaper knows, by the name it writes. The order is the order calls are written in. */
export const PARAMS = [
  'attack', 'decay', 'sustain', 'release',
  'gain',
  'lpf', 'lpq', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease',
  'hpf', 'hpq',
  'crush', 'shape', 'distort', 'distortvol',
  'pan',
  'delay', 'delaysync', 'delaytime', 'delayfeedback',
  'room', 'roomsize',
  'orbit',
] as const;
export type Param = (typeof PARAMS)[number];

const GROUPS: Param[][] = [
  ['attack', 'decay', 'sustain', 'release'],
  ['lpf', 'lpq', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease'],
  ['hpf', 'hpq'],
  ['crush', 'shape', 'distort', 'distortvol'],
  ['delay', 'delaysync', 'delaytime', 'delayfeedback'],
  ['room', 'roomsize'],
];

/** Which controls each function sets. Several means it takes a list, as in lpf("600:8"). */
const CALLS = new Map<string, (Param | null)[]>();
const define = (names: string, ...sets: (Param | null)[]) => names.split(' ').forEach((n) => CALLS.set(n, sets));
define('attack att', 'attack');
define('decay dec', 'decay');
define('sustain sus', 'sustain');
define('release rel', 'release');
define('adsr', 'attack', 'decay', 'sustain', 'release');
define('ad', 'attack', 'decay');
define('ds', 'decay', 'sustain');
define('ar', 'attack', 'release');
define('gain', 'gain');
define('lpf cutoff ctf lp', 'lpf', 'lpq', 'lpenv');
define('lpq resonance', 'lpq');
define('lpenv lpe', 'lpenv');
define('lpattack lpa', 'lpattack');
define('lpdecay lpd', 'lpdecay');
define('lpsustain lps', 'lpsustain');
define('lprelease lpr', 'lprelease');
define('hpf hcutoff hp', 'hpf', 'hpq', null);
define('hpq hresonance', 'hpq');
define('crush', 'crush');
define('shape', 'shape', null);
define('distort dist', 'distort', 'distortvol', null);
define('distortvol distvol', 'distortvol');
define('pan', 'pan');
define('delay', 'delay', 'delaytime', 'delayfeedback');
define('delaysync delays', 'delaysync');
define('delaytime delayt dt', 'delaytime');
define('delayfeedback delayfb dfb', 'delayfeedback');
// The installed Strudel takes a size here as room("1:4") but its audio engine ignores it.
define('room', 'room', null);
define('roomsize size sz rsize', 'roomsize');
define('orbit o', 'orbit');

export const paramSpec = (param: Param): ScrubSpec =>
  param === 'delaysync' ? { label: 'echo spacing', min: 1 / 16, max: 1, step: 1 / 16, px: 10, less: 'tight', more: 'wide', unit: 'of a loop' } : specOf(param)!;

interface Num {
  from: number;
  to: number;
  text: string;
  value: number;
}

export interface Setting {
  /** Offsets of the call that sets it, any line break before its dot included. */
  from: number;
  to: number;
  /** One value to draw: the number, or the middle of all the numbers a pattern moves through. Null if it can't be told from the code. */
  value: number | null;
  /** The lowest and highest number a pattern moves through. The same as the value when it stands still. */
  min: number;
  max: number;
  /** The numbers in the code to change. None if the value is implied, like the sustain of .ds(".1"). */
  nums: Num[];
  /** The argument as written. */
  text: string;
}

export interface Sound {
  /** Where the layer's expression starts and ends. */
  from: number;
  to: number;
  settings: Partial<Record<Param, Setting>>;
  /** Names in the layer's s("…") strings. */
  sounds: string[];
  /** The type of filter: '24db' and 'ladder' are steeper. */
  ftype: string;
  /** The code gives its notes a length, so a sample stops with its note. */
  clipped: boolean;
  /** Calls that change the sound of some notes only, like sometimes(x => x.lpf(300)), and what they set. */
  inside: { fn: string; sets: Param[]; from: number }[];
  /** The chain starts from something defined elsewhere, which may shape the sound as well. */
  startsFrom?: string;
}

interface Call {
  name: string;
  /** Where the code before it ends, so any line break before the dot belongs to it. */
  from: number;
  to: number;
  args: (Expression | SpreadElement)[];
  first: boolean;
}

function chainOf(node: Expression): { calls: Call[]; root: Expression } {
  const calls: Call[] = [];
  let at: Expression = node;
  while (at.type === 'CallExpression') {
    const { callee, arguments: args } = at as CallExpression;
    if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
      calls.unshift({ name: callee.property.name, from: (callee.object as Node).end, to: at.end, args, first: false });
      at = callee.object as Expression;
    } else {
      if (callee.type === 'Identifier') calls.unshift({ name: callee.name, from: at.start, to: at.end, args, first: true });
      break;
    }
  }
  return { calls, root: at };
}

/** Where the dot of a call is: `from` moved past spaces and comments. */
export function dotOf(code: string, from: number): number {
  const gap = /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/.exec(code.slice(from))![0];
  return from + gap.length;
}

function numberOf(node: Node): number | null {
  const n = node as any;
  if (n.type === 'Literal') return typeof n.value === 'number' ? n.value : null;
  if (n.type === 'UnaryExpression' && n.operator === '-') {
    const v = numberOf(n.argument);
    return v === null ? null : -v;
  }
  if (n.type === 'BinaryExpression' && n.operator === '/') {
    const a = numberOf(n.left);
    const b = numberOf(n.right);
    return a === null || !b ? null : a / b;
  }
  return null;
}

const middle = (values: number[], spec: ScrubSpec) => {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return spec.log ? Math.sqrt(Math.max(1, lo) * Math.max(1, hi)) : (lo + hi) / 2;
};

function settingOf(param: Param, call: Call, text: string, nums: Num[]): Setting {
  const values = nums.map((n) => n.value);
  return {
    from: call.from,
    to: call.to,
    value: values.length ? middle(values, paramSpec(param)) : null,
    min: Math.min(...values),
    max: Math.max(...values),
    nums,
    text,
  };
}

function readCall(code: string, call: Call, into: Sound['settings']) {
  const sets = CALLS.get(call.name);
  if (!sets) return;
  const arg = call.args[0];
  if (!arg) return;
  const text = code.slice(arg.start, arg.end);
  const put = (i: number, nums: Num[]) => {
    const param = sets[i];
    if (param) into[param] = settingOf(param, call, text, nums);
  };

  const value = numberOf(arg);
  if (value !== null) put(0, [{ from: arg.start, to: arg.end, text, value }]);
  else if (/^["`]\s*-?[\d.]+(:-?[\d.]+)*\s*["`]$/.test(text)) {
    let at = arg.start + 1 + /^\s*/.exec(text.slice(1))![0].length;
    text.slice(1, -1).trim().split(':').forEach((part, i) => {
      if (i < sets.length) put(i, [{ from: at, to: at + part.length, text: part, value: Number(part) }]);
      at += part.length + 1;
    });
  } else {
    const label = paramSpec(sets[0]!).label;
    const nums = findNumbers(code.slice(call.from, call.to))
      .filter((n) => n.fn === call.name && n.spec.label === label)
      .map((n) => ({ from: n.from + call.from, to: n.to + call.from, text: n.text, value: n.value }));
    put(0, nums);
    // A pattern of lists: the later items change along, in ways too tangled to drag here.
    if (/^["`]/.test(text) && text.includes(':')) for (let i = 1; i < sets.length; i++) put(i, []);
  }

  const only = into[sets[0]!];
  if (sets.length < 2 || !only) return;
  // What these fill in for themselves when given fewer numbers.
  const given = value !== null || !text.includes(':');
  if (!given) return;
  const imply = (param: Param, v: number | null) => (into[param] = { ...only, value: v, min: v ?? NaN, max: v ?? NaN, nums: [] });
  if (call.name === 'ds') imply('sustain', 0);
  if (call.name === 'ad') imply('decay', only.value);
  if (call.name === 'ar') imply('release', only.value);
}

/** Calls inside function arguments, as in off(1/8, x => x.gain(.4)). */
function setInside(call: Call): Param[] {
  const found = new Set<Param>();
  const walk = (node: any, inFunction: boolean) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, inFunction));
    const fn = inFunction || node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || call.first;
    if (fn && node.type === 'CallExpression') {
      const name = node.callee.type === 'MemberExpression' ? node.callee.property.name : node.callee.name;
      const lists = /^(adsr|ad|ds|ar)$/.test(name) || node.arguments[0]?.raw?.includes(':');
      for (const p of (CALLS.get(name) ?? []).slice(0, lists ? undefined : 1)) if (p) found.add(p);
    }
    for (const key in node) if (key !== 'type') walk(node[key], fn);
  };
  walk(call.args, false);
  return [...found];
}

const PARSE = { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true } as const;

/** Reads the layer whose expression starts at `start`. Null when it can't be read, for instance half-typed. */
export function readSound(code: string, start: number): Sound | null {
  let node: Expression;
  try {
    node = parseExpressionAt(code, start, PARSE);
  } catch {
    return null;
  }
  const { calls, root } = chainOf(node);
  if (!calls.length && root.type !== 'Identifier') return null;
  const settings: Sound['settings'] = {};
  const inside: Sound['inside'] = [];
  let ftype = '12db';
  let clipped = false;
  for (const call of calls) {
    readCall(code, call, settings);
    const sets = CALLS.has(call.name) ? [] : setInside(call);
    if (sets.length) inside.push({ fn: call.name, sets, from: call.from });
    const arg = call.args[0] as any;
    if (call.name === 'ftype' && arg?.type === 'Literal') ftype = typeof arg.value === 'number' ? ['12db', 'ladder', '24db'][arg.value % 3] : arg.value;
    if (/^(clip|legato|loop|loopAt|fit)$/.test(call.name)) clipped = true;
  }
  const text = code.slice(node.start, node.end);
  const sounds = [...text.matchAll(/(?<![\w$])(?:s|sound)\s*\(\s*(["'`])([\s\S]*?)\1/g)].flatMap(([, , names]) => names.match(/[A-Za-z]\w*/g) ?? []);
  return {
    from: node.start,
    to: node.end,
    settings,
    sounds: [...new Set(sounds)],
    ftype,
    clipped,
    inside,
    startsFrom: root.type === 'Identifier' ? root.name : undefined,
  };
}

export interface Part {
  /** Same key as in the layer panel, or '' for code without layers. */
  key: string;
  name: string;
  start: number;
  end: number;
}

/** The layers of the song, or its one expression if it isn't written in layers. */
export function partsOf(code: string): Part[] {
  const { layers } = parseLayers(code);
  if (layers.length) return layers.map(({ key, name, start, end }) => ({ key, name, start, end }));
  try {
    const last = parse(code, PARSE).body.at(-1);
    if (last?.type !== 'ExpressionStatement') return [];
    const { calls } = chainOf(last.expression);
    // setcpm(…) and friends set things up; they aren't the song.
    if (calls.length === 1 && /^(setcpm|setcps|samples|hush|aliasBank|register)$/i.test(calls[0].name)) return [];
    return calls.length ? [{ key: '', name: 'your song', start: last.expression.start, end: last.expression.end }] : [];
  } catch {
    return [];
  }
}

/** The layer the caret is in. Its label, and the comments under it, count too. */
export function partAt(code: string, parts: Part[], caret: number): Part | undefined {
  return parts.find((p) => caret >= p.start && caret <= p.end) ?? parts.filter((p) => code.lastIndexOf('\n', p.start - 1) < caret).pop();
}

/** What a snippet needs from the rest of the song to run on its own: its const, let and function lines. */
export function definitionsIn(code: string): string {
  try {
    return parse(code, PARSE)
      .body.filter((n) => n.type === 'VariableDeclaration' || n.type === 'FunctionDeclaration')
      .map((n) => code.slice(n.start, n.end))
      .join('\n');
  } catch {
    return '';
  }
}

/** The layer's code up to the calls that draw it or silence it in some sections, to play it outside the song. */
export function playable(code: string, start: number): string {
  const { calls } = chainOf(parseExpressionAt(code, start, PARSE));
  let i = calls.length;
  while (i > 1 && comesLast(calls[i - 1])) i--;
  const sound = readSound(code, start)!;
  return code.slice(sound.from, i > 0 ? calls[i - 1].to : sound.to);
}

// ---- writing

/** ".15" rather than "0.15", the way the rest of the app writes. */
export function write(param: Param, value: number): string {
  if (param === 'delaysync') {
    let [n, d] = [Math.max(1, Math.round(value * 16)), 16];
    while (n % 2 === 0 && d > 1) [n, d] = [n / 2, d / 2];
    return d === 1 ? String(n) : `${n}/${d}`;
  }
  return formatLike(value, '.');
}

const splice = (code: string, from: number, to: number, text: string) => code.slice(0, from) + text + code.slice(to);

/** Lines longer than this get a new line for the next call. It is about what the editor pane shows. */
const WIDE = 58;
/** Calls that belong together, like decay and sustain, may go this much further to stay on one line. */
const TOGETHER = 10;
/** Calls that draw or route the finished layer and read best last. */
const LAST = /^(_.*|pianoroll|punchcard|wordfall|scope|tscope|fscope|spectrum|spiral|pitchwheel|markcss|color|p|play|hush|log)$/;
/** So does the mask that says in which sections the layer plays. The timeline and the guide look for it at the end. */
const SECTIONS = /^<[01](?:!\d+)?(?: [01](?:!\d+)?)*>$/;
const comesLast = ({ name, args }: Call) => LAST.test(name) || (name === 'mask' && args.length === 1 && args[0].type === 'Literal' && SECTIONS.test(String(args[0].value)));

function insertCall(code: string, sound: Sound, param: Param, text: string): string {
  const call = `.${text}`;
  const { calls } = chainOf(parseExpressionAt(code, sound.from, PARSE));
  const order = (p: Param) => PARAMS.indexOf(p);
  const group = GROUPS.find((g) => g.includes(param)) ?? [param];

  // Next to its relatives, in the usual order. After a call that already implies a value, so as to win from it.
  const implied = sound.settings[param];
  const relatives = calls.filter((c) => CALLS.get(c.name)?.some((p) => p && group.includes(p)));
  const before = relatives.filter((c) => order(CALLS.get(c.name)![0]!) < order(param) || CALLS.get(c.name)!.length > 1).pop();
  let at: number;
  if (implied) at = implied.to;
  else if (before) at = before.to;
  else if (relatives.length && !relatives[0].first) at = dotOf(code, relatives[0].from);
  else {
    let i = calls.length;
    while (i > 1 && comesLast(calls[i - 1])) i--;
    // Notes that a function treats differently must stay different, so set the usual value before it.
    const special = calls.findIndex((c) => !c.first && !CALLS.has(c.name) && setInside(c).includes(param));
    if (special > 0) i = Math.min(i, special);
    at = i > 0 ? calls[i - 1].to : sound.to;
  }

  const lineStart = code.lastIndexOf('\n', at - 1) + 1;
  const chained = /\n([ \t]*)\./.exec(code.slice(sound.from, sound.to));
  const indent = chained?.[1] ?? `${/^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', sound.from - 1) + 1))![0]}  `;
  const fits = WIDE + (relatives.length ? TOGETHER : 0);
  if (at - lineStart + call.length <= fits) {
    // What follows on the line moves down if it no longer fits, unless it belongs with this call.
    const next = calls.find((c) => c.from === at);
    const rest = /^[^\n]*/.exec(code.slice(at))![0];
    const pushed = next && rest.startsWith('.') && !relatives.includes(next) && at - lineStart + call.length + rest.length > fits;
    return splice(code, at, at, pushed ? `${call}\n${indent}` : call);
  }
  return splice(code, at, at, `\n${indent}${call}`);
}

/** The layer's code with one control set. A pattern keeps its shape and moves as a whole. */
export function setParam(code: string, start: number, param: Param, value: number): string {
  const sound = readSound(code, start);
  if (!sound) return code;
  const setting = sound.settings[param];
  if (setting && setting.value === null) return code;
  if (!setting?.nums.length) return insertCall(code, sound, param, `${param}(${write(param, value)})`);

  const spec = paramSpec(param);
  const old = setting.value!;
  const wide = { ...spec, min: Math.min(spec.min, setting.min), max: Math.max(spec.max, setting.max) };
  let out = code;
  for (const n of [...setting.nums].reverse()) {
    const moved = setting.nums.length === 1 ? value : spec.log ? n.value * (value / Math.max(1, old)) : n.value + value - old;
    const inString = /["`]/.test(setting.text[0]);
    const text = param === 'delaysync' && !inString ? write(param, moved) : formatLike(setting.nums.length === 1 ? moved : tidy(moved, wide), /^-?0\./.test(n.text) ? n.text : '.');
    out = splice(out, n.from, n.to, text);
  }
  return out;
}

/** The layer's code without the calls that set only these controls. */
export function removeParams(code: string, start: number, params: readonly Param[]): string {
  const sound = readSound(code, start);
  if (!sound) return code;
  let out = code;
  for (const c of chainOf(parseExpressionAt(code, start, PARSE)).calls.reverse()) {
    const sets = CALLS.get(c.name);
    if (c.first || !sets?.every((p) => !p || params.includes(p))) continue;
    const dot = dotOf(out, c.from);
    // Keep the line break when more calls follow on the same line, and keep any comment.
    const keepGap = /^[ \t]*\./.test(out.slice(c.to)) || out.slice(c.from, dot).trim() !== '';
    out = splice(out, keepGap ? dot : c.from, c.to, '');
  }
  return out;
}
