import { mini2ast } from '@strudel/mini';
import { parse } from 'acorn';
import { parseLayers } from '../layers/parseLayers.ts';
import { expressionIn } from '../layers/structure.ts';
import { parseSongLine, type NamedSection } from './songLine.ts';

/**
 * Reads a song's structure out of its code, without running it.
 *
 * Strudel has a handful of ways to say "this now, that later", all measured in
 * cycles (bars here):
 *
 *   arrange([8, verse], [4, chorus])     sections, one after another
 *   "<verse!8 chorus!4>".pick({...})     the same, by name
 *   cat(a, b)                            one bar each
 *   .mask("<0!8 1!8>")                   a gate: when a part is silent
 *   note("<c2 eb2 f2 g2>")               one step per bar
 *
 * Every layer becomes a lane with the structures found in its code, each step
 * keeping the source range it came from. The song's sections are then the
 * stretches between the moments where any lane is switched or replaced, or the
 * ones a `// song: Intro 16, Drop 16` line names. edit.ts writes both.
 */

export interface Step {
  /** In bars from the start of the structure. */
  from: number;
  to: number;
  label: string;
  /** The label is a name someone chose, not just the code itself. */
  named: boolean;
  /** The code of this step: equal text means the same music. */
  text: string;
  src: [number, number];
  /** Nothing plays here. */
  off: boolean;
}

export type StructureKind = 'section' | 'gate' | 'steps';

export interface Structure {
  kind: StructureKind;
  /** The code that made it, e.g. `arrange` or `<...>`. */
  via: string;
  bars: number;
  steps: Step[];
  /** This is the lane's own section mask, the one the timeline edits. */
  own?: boolean;
}

export interface Lane {
  name: string;
  /** The name was guessed from the code. */
  guessed: boolean;
  /** Muted in the code with an underscore. */
  muted: boolean;
  src: [number, number];
  /** Code that belongs to this lane: its own, then the variables it uses. */
  ranges: [number, number][];
  /** What the lane's blocks show, or null when it plays the same bar over and over. */
  main: Structure | null;
  gates: Structure[];
  /** Where a mask can be added; null when the part can't take one. */
  end: number | null;
  /** The whole `.mask("<1!8 0!8>")` call at the end of the part, if it has one. */
  mask: [number, number] | null;
  /** The code puts sections together, with arrange() for one, and that decides when the part plays. */
  arranged?: boolean;
  /** Made in a loop: several layers that share this code. */
  copies?: boolean;
}

export interface Section {
  from: number;
  to: number;
  name: string;
  /** Sections with the same key play the same things. */
  key: string;
  /** The code behind it, one range per part. */
  src: [number, number][];
  /** Indexes of the lanes that play here, as far as the code says. */
  playing: number[];
}

export interface Song {
  /** Length in bars before everything repeats. */
  bars: number;
  /** The parts have lengths that don't fit together, so the map only holds for the first time through. */
  drifts: boolean;
  /** 'song' has sections; 'loop' only has steps that change per bar. */
  form: 'song' | 'loop';
  sections: Section[];
  lanes: Lane[];
  /** All sections come from masks the timeline can rewrite, so their lengths can change too. */
  flexible: boolean;
}

/** Longer than this and the parts are drifting against each other rather than forming a song, or a loop. */
const MAX_BARS = { song: 512, loop: 64 };
/** Time is compared in 1/48ths of a bar, which fits both 1/16ths and triplets. */
const UNIT = 48;
const EPS = 1e-6;

type Node = any;

// ---- mini-notation: "<a!2 b>" as steps over bars

const REST = new Set(['~', '-']);
const OFF_VALUES = new Set(['~', '-', '0', 'f', 'false']);

const atomsOf = (node: Node): string[] => {
  if (!node || typeof node !== 'object') return [];
  if (node.type_ === 'atom') return [String(node.source_)];
  if (node.type_ === 'element') return atomsOf(node.source_);
  return Array.isArray(node.source_) ? node.source_.flatMap(atomsOf) : [];
};

/**
 * The steps of a string that is one `<...>`, or null if it isn't or if it
 * repeats within a bar. `at` is the offset of the opening quote in the code.
 */
export function miniSteps(content: string, at = 0, atLeast = 2): Pick<Structure, 'bars' | 'steps'> | null {
  let ast: Node;
  try {
    ast = mini2ast(`"${content}"`);
  } catch {
    return null;
  }
  if (ast.arguments_?.alignment !== 'fastcat' || ast.source_.length !== 1) return null;
  const outer = ast.source_[0];
  if (outer.source_?.arguments_?.alignment !== 'polymeter_slowcat') return null;

  let scale = 1;
  for (const op of outer.options_?.ops ?? []) {
    const amount = Number(op.arguments_?.amount?.source_);
    if (op.type_ !== 'stretch' || !(amount > 0)) return null;
    scale *= op.arguments_.type === 'slow' ? amount : 1 / amount;
  }

  // "<a b, c d e>" is two voices; the longest one says the most about the form.
  let best: Pick<Structure, 'bars' | 'steps'> | null = null;
  for (const voice of outer.source_.source_) {
    const steps: Step[] = [];
    let t = 0;
    for (const el of voice.source_) {
      const raw = content.slice(el.location_.start.offset - 1, el.location_.end.offset - 1);
      const from = at + el.location_.start.offset + (raw.length - raw.trimStart().length);
      const length = Number(el.options_?.weight ?? 1) * scale;
      const text = raw.trim();
      // The label leaves out how long it lasts: the block's width says that.
      const label = text.replace(/(?:[!@]\d*\.?\d*)+$/, '').replace(/^\[([^[\]]*)\]$/, '$1');
      const rests = atomsOf(el);
      steps.push({
        from: t,
        to: t + length,
        label,
        named: false,
        text: label,
        src: [from, from + text.length],
        off: rests.length > 0 && rests.every((a) => REST.has(a)),
      });
      t += length;
    }
    if (steps.length >= atLeast && t > 1 + EPS && (!best || t > best.bars)) best = { bars: t, steps };
  }
  return best;
}

const asGate = (s: Pick<Structure, 'bars' | 'steps'>): Step[] =>
  s.steps.map((step) => {
    const off = atomsOfText(step.label).every((a) => OFF_VALUES.has(a));
    return { ...step, off, label: off ? 'silent' : 'plays' };
  });
const atomsOfText = (label: string) => label.split(/[\s[\]<>,]+/).filter(Boolean);

// ---- walking the JavaScript

/** Calls that rearrange time in ways a straight timeline can't show, so what's inside them is left alone. */
const BENDS_TIME = new Set(
  'inside outside ribbon rib zoom zoomArc zoomarc compress hurry palindrome early late linger brak iter iterBack'.split(' '),
);
const SQUEEZES = new Set('seq sequence fastcat stepcat timecat timeCat polymeter polyrhythm pm pr'.split(' '));
const PICKS = /^(pick|inhabit|squeeze)/;
/** A mask that is only a list of on and off bars, the way the timeline writes it. */
export const SECTION_MASK = /^<[01](?:!\d+)?(?: [01](?:!\d+)?)*>$/;
const LEVELS = new Set(['gain', 'velocity', 'postgain']);

/** The section mask chained onto a part. It may be followed by other calls, as long as those leave time alone. */
function sectionMask(code: string, node: Node): { range: [number, number]; string: Node } | null {
  for (; node?.type === 'CallExpression' && node.callee.type === 'MemberExpression'; node = node.callee.object) {
    const { property } = node.callee;
    const [arg] = node.arguments;
    if (property.name === 'mask' && node.arguments.length === 1 && code[arg.start] === '"' && SECTION_MASK.test(arg.value)) {
      return { range: [code.lastIndexOf('.', property.start), node.end], string: arg };
    }
    if (BENDS_TIME.has(property.name) || PICKS.test(property.name) || property.name === 'slow' || property.name === 'fast') return null;
  }
  return null;
}

class Reader {
  readonly found: Structure[] = [];
  readonly ranges: [number, number][] = [];
  private seen = new Set<string>();

  private code: string;
  private vars: Map<string, Node>;
  private skip: Set<Node>;
  private ownMask: Node;

  constructor(code: string, vars: Map<string, Node>, skip: Set<Node> = new Set(), ownMask: Node = null) {
    this.code = code;
    this.vars = vars;
    this.skip = skip;
    this.ownMask = ownMask;
  }

  /** Collects the structures in an expression. `scale` is how many bars one of its cycles takes. */
  visit(node: Node, scale = 1, role: 'gate' | 'level' | null = null): void {
    if (!node || this.skip.has(node)) return;
    switch (node.type) {
      case 'Literal':
        if (typeof node.value === 'string' && this.code[node.start] === '"') this.mini(node.start, node.end, scale, role);
        return;
      case 'TemplateLiteral':
        if (!node.expressions.length) this.mini(node.start, node.end, scale, role);
        return;
      case 'Identifier': {
        const init = this.vars.get(node.name);
        if (!init || this.seen.has(node.name)) return;
        this.seen.add(node.name);
        this.ranges.push([init.start, init.end]);
        return this.visit(init, scale, role);
      }
      case 'AwaitExpression':
        return this.visit(node.argument, scale, role);
      case 'CallExpression':
        return this.call(node, scale, role);
    }
  }

  private call(node: Node, scale: number, role: 'gate' | 'level' | null) {
    const { callee, arguments: args } = node;
    if (callee.type === 'Identifier') {
      const name = callee.name;
      if (name === 'arrange') return this.arrange(args, scale);
      if (name === 'cat' || name === 'slowcat') return this.cat(name, args, scale);
      if (BENDS_TIME.has(name) || SQUEEZES.has(name)) return;
      if (name === 'slow' || name === 'fast') {
        const by = this.number(args[0]);
        if (by) this.visit(args[1], name === 'slow' ? scale * by : scale / by, role);
        return;
      }
      for (const a of args) this.visit(a, scale, role);
      return;
    }
    if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return;
    const name = callee.property.name;
    if (BENDS_TIME.has(name)) return;
    if (name === 'slow' || name === 'fast') {
      const by = this.number(args[0]);
      if (by) this.visit(callee.object, name === 'slow' ? scale * by : scale / by, role);
      return;
    }
    if (PICKS.test(name) && this.pick(name, callee.object, args[0], scale)) return;
    this.visit(callee.object, scale, role);
    const inner = name === 'mask' ? 'gate' : LEVELS.has(name) ? 'level' : null;
    for (const a of args) this.visit(a, scale, inner);
  }

  private mini(start: number, end: number, scale: number, role: 'gate' | 'level' | null) {
    const found = miniSteps(this.code.slice(start + 1, end - 1), start, role === 'gate' ? 1 : 2);
    if (!found) return;
    const gate = asGate(found);
    // "<1!16>" changes nothing, but "<0!16>" silences the part.
    if (gate.length === 1 && !gate[0].off) return;
    const own = start === this.ownMask?.start;
    const isGate = role === 'gate' || (role === 'level' && gate.some((s) => s.off));
    this.add({ kind: isGate ? 'gate' : 'steps', via: role === 'gate' ? 'mask' : '<...>', bars: found.bars, steps: isGate ? gate : found.steps, own }, scale);
  }

  private add(s: Structure, scale: number) {
    const bars = s.bars * scale;
    if (bars <= 1 + EPS) return;
    this.found.push({ ...s, bars, steps: s.steps.map((x) => ({ ...x, from: x.from * scale, to: x.to * scale })) });
  }

  private arrange(args: Node[], scale: number) {
    const steps: Step[] = [];
    let t = 0;
    for (const arg of args) {
      const bars = arg.type === 'ArrayExpression' ? this.number(arg.elements[0]) : null;
      if (!bars) return;
      steps.push(this.section(arg.elements[1], [arg.start, arg.end], t, (t += bars)));
    }
    if (steps.length) this.add({ kind: 'section', via: 'arrange', bars: t, steps }, scale);
  }

  private cat(via: string, args: Node[], scale: number) {
    if (args.some((a) => a.type === 'SpreadElement')) return;
    this.add({ kind: 'section', via, bars: args.length, steps: args.map((a, i) => this.section(a, [a.start, a.end], i, i + 1)) }, scale);
  }

  private section(value: Node, src: [number, number], from: number, to: number): Step {
    if (value?.type === 'Identifier' && this.vars.has(value.name)) this.own(value.name);
    const text = value ? this.code.slice(value.start, value.end) : 'silence';
    const comment = /^\s*,?[ \t]*\/\/[ \t]*(\S.*?)[ \t]*(?:\n|$)/.exec(this.code.slice(src[1]));
    const isName = value?.type === 'Identifier' && text !== 'silence';
    return {
      from,
      to,
      label: comment?.[1] ?? text.replace(/\s+/g, ' '),
      named: !!comment || isName,
      text,
      src,
      off: text === 'silence' || /^["'`]\s*[~-]\s*["'`]$/.test(text),
    };
  }

  /** Marks a variable's code (and what it uses) as this lane's, without reading structure from it. */
  private own(name: string) {
    if (this.seen.has(name)) return;
    this.seen.add(name);
    const init = this.vars.get(name)!;
    this.ranges.push([init.start, init.end]);
    const go = (n: Node) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(go);
      if (n.type === 'Identifier' && this.vars.has(n.name)) this.own(n.name);
      for (const k in n) if (k !== 'type') go(n[k]);
    };
    go(init);
  }

  /** `"<verse!8 chorus!4>".pick({ verse: ..., chorus: ... })`: steps that lead to their definitions. */
  private pick(name: string, order: Node, table: Node, scale: number): boolean {
    const reader = new Reader(this.code, this.vars);
    reader.visit(order, 1);
    const steps = reader.found.find((s) => s.kind === 'steps');
    if (!steps) return false;
    if (table?.type === 'Identifier' && this.vars.has(table.name)) {
      this.own(table.name);
      table = this.vars.get(table.name);
    }
    const entries = new Map<string, Node>();
    if (table?.type === 'ArrayExpression') table.elements.forEach((e: Node, i: number) => entries.set(String(i), e));
    else if (table?.type === 'ObjectExpression') {
      for (const p of table.properties) if (p.type === 'Property') entries.set(String(p.key.name ?? p.key.value), p);
    } else return false;
    this.add(
      {
        kind: 'section',
        via: name,
        bars: steps.bars,
        steps: steps.steps.map((s) => {
          const entry = entries.get(s.label);
          if (!entry) return s;
          const value = entry.type === 'Property' ? entry.value : entry;
          if (value.type === 'Identifier' && this.vars.has(value.name)) this.own(value.name);
          const text = this.code.slice(value.start, value.end);
          const label = value.type === 'Identifier' && /^\d+$/.test(s.label) ? value.name : s.label;
          return { ...s, label, named: /^[A-Za-z]/.test(label), text, src: [entry.start, entry.end], off: s.off || text === 'silence' };
        }),
      },
      scale,
    );
    return true;
  }

  private number(node: Node): number | null {
    if (!node) return null;
    if (node.type === 'Literal') return typeof node.value === 'number' && node.value > 0 ? node.value : null;
    if (node.type === 'Identifier') return this.vars.has(node.name) ? this.number(this.vars.get(node.name)) : null;
    if (node.type === 'BinaryExpression') {
      const a = this.number(node.left);
      const b = this.number(node.right);
      if (a === null || b === null) return null;
      const r = node.operator === '*' ? a * b : node.operator === '/' ? a / b : node.operator === '+' ? a + b : node.operator === '-' ? a - b : 0;
      return r > 0 ? r : null;
    }
    return null;
  }
}

// ---- putting the lanes together

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** The shortest whole number of bars all these lengths fit into, or null if it is more than `max`. */
export function commonBars(lengths: number[], max: number): number | null {
  let all = UNIT;
  for (const l of lengths) {
    const units = Math.round(l * UNIT);
    if (Math.abs(units - l * UNIT) > 1e-3) return null;
    all = (all / gcd(all, units)) * units;
    if (all > max * UNIT) return null;
  }
  return all / UNIT;
}

/** The step playing at a bar position; structures repeat. */
export function stepAt(s: Structure, bar: number): Step {
  const t = (((bar + EPS) % s.bars) + s.bars) % s.bars;
  return s.steps.find((x) => t < x.to) ?? s.steps[s.steps.length - 1];
}

/** Whether a lane is switched on at a bar, going by the code. `beside` leaves its own section mask out of it. */
export function isOnAt(lane: Lane, bar: number, beside = false): boolean {
  const off = (s: Structure | null) => !!s && !(beside && s.own) && stepAt(s, bar).off;
  return !lane.muted && !lane.gates.some(off) && !off(lane.main);
}

/** What `.mask(...)` can be put behind as it is. */
const CHAINABLE = new Set(['CallExpression', 'Identifier', 'MemberExpression', 'Literal', 'TemplateLiteral']);

const longest = (list: Structure[]) => list.reduce<Structure | null>((a, b) => (a && a.bars >= b.bars ? a : b), null);

/** Everything the map shows, or null when the code doesn't parse or has no parts. */
export function readSong(code: string): Song | null {
  let program: Node;
  try {
    program = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true });
  } catch {
    return null;
  }
  const vars = new Map<string, Node>();
  for (const n of program.body) {
    if (n.type !== 'VariableDeclaration') continue;
    for (const d of n.declarations) if (d.id.type === 'Identifier' && d.init) vars.set(d.id.name, d.init);
  }

  const { layers, kind, song: whole } = parseLayers(code);
  const last = [...program.body].reverse().find((n: Node) => n.type === 'ExpressionStatement');
  const parts = layers.length
    ? layers.map((l) => ({ name: l.name, guessed: l.nameGuessed, muted: l.mutedInCode, src: [l.start, l.end] as [number, number], node: expressionIn(program.body, l.start, l.end), layer: l }))
    : last
      ? [{ name: 'song', guessed: true, muted: false, src: [last.start, last.end] as [number, number], node: last.expression, layer: undefined }]
      : [];
  if (!parts.length) return null;

  // stack(a, b).mask(...): what is chained onto the stack counts for every part in it.
  const nodes = new Set<Node>(parts.map((p) => p.node));
  const shared = new Reader(code, vars, nodes);
  if (whole) shared.visit(expressionIn(program.body, ...whole));
  else for (const n of program.body) {
    const root = n.type === 'LabeledStatement' ? n.body.expression : n.expression;
    if (root && !nodes.has(root) && parts.some((p) => p.node && p.node.start >= root.start && p.node.end <= root.end)) shared.visit(root);
  }

  const arrangement = kind === 'arranged' ? longest(shared.found.filter((s) => s.kind === 'section')) : null;
  const lanes: Lane[] = parts.map(({ name, guessed, muted, src, node, layer }) => {
    if (kind === 'arranged') {
      // Bars start over in every section, so what a part's own code does per bar has no fixed place in the song.
      const main = arrangement && { ...arrangement, steps: arrangement.steps.map((s) => ({ ...s, off: s.off || !layer!.sections!.includes(s.src[0]) })) };
      const gates = shared.found.filter((s) => s.kind === 'gate');
      return { name, guessed, muted, src, ranges: [src, ...layer!.uses!], main, gates, end: null, mask: null, arranged: true, copies: layer!.copies };
    }
    const mask = layers.length ? sectionMask(code, node) : null;
    const reader = new Reader(code, vars, undefined, mask?.string);
    reader.visit(node);
    const all = [...reader.found, ...shared.found];
    const gates = all.filter((s) => s.kind === 'gate');
    const main = longest(all.filter((s) => s.kind === 'section')) ?? longest(gates) ?? longest(all);
    const end = layers.length && !muted && !layer?.list && CHAINABLE.has(node?.type) ? node.end : null;
    return { name, guessed, muted, src, ranges: [src, ...reader.ranges], main, gates, end, mask: mask && mask.range, copies: layer?.copies };
  });

  const formOf = (l: Lane) => [...new Set([...l.gates, ...(l.main && l.main.kind !== 'steps' ? [l.main] : [])])];
  const formal = lanes.flatMap(formOf);
  const lengths = (formal.length ? formal : lanes.flatMap((l) => (l.main ? [l.main] : []))).map((s) => s.bars);
  const max = MAX_BARS[formal.length ? 'song' : 'loop'];
  const common = commonBars(lengths, max);
  const flexible = formal.every((s) => s.own);
  // The song line says how long the song is, as long as everything that comes and goes fits into it.
  const named = parseSongLine(code);
  const total = named?.reduce((a, s) => a + s.bars, 0) ?? 0;
  if (named && total > 1 && total <= MAX_BARS.song && (!formal.length || (common && total % common === 0))) {
    return { bars: total, lanes, flexible, drifts: false, form: 'song', sections: nameSections(lanes, formOf, total, named) };
  }
  const bars = common ?? Math.min(max, Math.ceil(Math.max(...lengths) - EPS));
  const base = { bars, lanes, flexible, drifts: common === null };
  if (!formal.length) return { ...base, form: 'loop', sections: barSections(lanes, bars) };
  return { ...base, form: 'song', sections: nameSections(lanes, formOf, bars, null) };
}

/** Code ranges of what the lanes play at a bar. */
function sourcesAt(lanes: Lane[], bar: number, pick: (l: Lane) => Structure[]): [number, number][] {
  const of = (list: Lane[]) => list.flatMap((l) => pick(l).map((s) => stepAt(s, bar).src));
  const on = of(lanes.filter((l) => isOnAt(l, bar)));
  const seen = new Set<string>();
  return (on.length ? on : of(lanes)).filter((r) => !seen.has(String(r)) && seen.add(String(r)));
}

const playingAt = (lanes: Lane[], bar: number) => lanes.flatMap((l, i) => (isOnAt(l, bar) ? [i] : []));

/** A loop has no sections, so each bar of it is a block. */
function barSections(lanes: Lane[], bars: number): Section[] {
  return Array.from({ length: bars }, (_, i) => ({
    from: i,
    to: i + 1,
    name: String(i + 1),
    key: lanes.map((l) => (l.main ? stepAt(l.main, i).text : '')).join('|'),
    src: sourcesAt(lanes, i, (l) => (l.main ? [l.main] : [])),
    playing: playingAt(lanes, i),
  }));
}

function nameSections(lanes: Lane[], formOf: (l: Lane) => Structure[], bars: number, named: NamedSection[] | null): Section[] {
  const forms = lanes.map(formOf);
  const keyAt = (bar: number) =>
    lanes.map((l, i) => (isOnAt(l, bar) ? forms[i].map((s) => (s.kind === 'section' ? stepAt(s, bar).text : 'on')).join('+') : 'off')).join('|');
  const make = (from: number, to: number, name: string, extra: [number, number][] = []): Section => ({
    from,
    to,
    name,
    key: keyAt(from),
    src: [...extra, ...sourcesAt(lanes, from, formOf)],
    playing: playingAt(lanes, from),
  });

  if (named) {
    let t = 0;
    return named.map((s) => make(t, (t += s.bars), s.name, [s.src]));
  }

  const cuts = new Set<number>([0]);
  for (const s of forms.flat()) {
    for (let offset = 0; offset < bars - EPS; offset += s.bars) {
      for (const step of s.steps) if (offset + step.from < bars - EPS) cuts.add(Math.round((offset + step.from) * UNIT) / UNIT);
    }
  }
  const starts = [...cuts].sort((a, b) => a - b).filter((at, i, all) => i === 0 || keyAt(at) !== keyAt(all[i - 1]));

  // Use the names in the code when the parts agree on one for every section.
  const nameAt = (bar: number): string | null => {
    const names = new Set<string>();
    lanes.forEach((l, i) => {
      if (!isOnAt(l, bar)) return;
      for (const s of forms[i]) if (s.kind === 'section') names.add(stepAt(s, bar).named ? stepAt(s, bar).label : '');
    });
    return names.size === 1 ? [...names][0] || null : null;
  };
  const names = starts.map(nameAt);
  const useNames = names.every((n) => n !== null);
  const letters = new Map<string, string>();
  return starts.map((from, i) => {
    const key = keyAt(from);
    if (!letters.has(key)) letters.set(key, letterFor(letters.size));
    return make(from, starts[i + 1] ?? bars, useNames ? names[i]! : letters.get(key)!);
  });
}

/** A, B, ... Z, A2, B2, ... */
function letterFor(i: number): string {
  return String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) + 1 : '');
}

/** Index of the lane a sound came from, by the code offsets Strudel puts on it, or -1. */
export function laneOfHap(lanes: Lane[], hap: { context?: { locations?: { start: number }[]; layer?: { start: number } } }): number {
  if (lanes.length === 1) return 0;
  // The layer panel tags what each labelled block plays, so blocks without a string are found too.
  const tagged = hap.context?.layer;
  if (tagged) return lanes.findIndex((l) => l.src[0] === tagged.start);
  const locs = hap.context?.locations ?? [];
  const inside = (r: [number, number]) => locs.some((l) => l.start >= r[0] && l.start < r[1]);
  const own = lanes.findIndex((l) => inside(l.src));
  return own !== -1 ? own : lanes.findIndex((l) => l.ranges.some(inside));
}
