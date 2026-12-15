import { m, mini2ast } from '@strudel/mini';

/**
 * The pure half of the rhythm x-ray: find the mini-notation string under the
 * cursor, then explain how it divides one loop (one cycle).
 *
 * Two sources of truth are combined:
 * - the mini-notation parse tree gives the *why* (brackets nest, `*` repeats,
 *   `<>` alternates), drawn as rows of nested boxes;
 * - querying the string as a pattern for one cycle gives the *what* (the
 *   exact events and their timing), which also decides which `<>` branch is
 *   playing, which Euclid slots are hits, and whether a `?` fired.
 */

/** A double-quoted or backtick string in the code. Strudel reads these as mini-notation. */
export interface MiniString {
  /** Index of the opening quote. */
  start: number;
  /** Index of the closing quote (or the end of line if it isn't closed yet). */
  end: number;
  content: string;
}

/** Finds every mini-notation string, skipping comments and single-quoted strings. */
export function findMiniStrings(code: string): MiniString[] {
  const out: MiniString[] = [];
  let i = 0;
  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];
    if (c === '/' && next === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? code.length : nl + 1;
    } else if (c === '/' && next === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close < 0 ? code.length : close + 2;
    } else if (c === '"' || c === '`' || c === "'") {
      let j = i + 1;
      while (j < code.length && code[j] !== c && !(c !== '`' && code[j] === '\n')) j += code[j] === '\\' ? 2 : 1;
      const end = Math.min(j, code.length);
      if (c !== "'") out.push({ start: i, end, content: code.slice(i + 1, end) });
      i = end + 1;
    } else {
      i++;
    }
  }
  return out;
}

/** The mini string whose inside (or closing quote) the position is at. */
export function stringAt(strings: MiniString[], pos: number): MiniString | null {
  return strings.find((s) => s.start < pos && pos <= s.end) ?? null;
}

export type BoxKind = 'step' | 'rest' | 'group' | 'repeat' | 'slow' | 'alt' | 'random' | 'poly' | 'euclid' | 'slot' | 'chance';

export interface Box {
  /** Position inside the loop, 0 to 1. */
  from: number;
  to: number;
  row: number;
  kind: BoxKind;
  label: string;
  /** Source range inside the string's content. */
  src: [number, number];
  /** Content offsets of the atoms (sounds/notes) inside this box. */
  atoms: number[];
  /** One sentence on what this box does, for hover. */
  title: string;
  /** First box of a repeated copy (drawn with a stronger left edge). */
  copyStart?: boolean;
  /** A sound that sits here but doesn't play this loop (a `?` coin flip, for example). */
  skipped?: boolean;
  /** For Euclid slots: whether this slot is a hit in the shown loop. */
  hit?: boolean;
}

export interface XEvent {
  from: number;
  to: number;
  label: string;
  /** Content offset of the atom that made it, which links it to its token color. */
  atom: number | null;
  /** False when the event started in an earlier loop (a long, stretched note). */
  onset: boolean;
}

export interface Token {
  start: number;
  end: number;
  text: string;
  rest: boolean;
  /** Index into the palette; tokens with the same text share a color. */
  color: number;
}

export interface Note {
  /** The piece of code it talks about. */
  code: string;
  text: string;
}

export interface Xray {
  content: string;
  cycle: number;
  boxes: Box[];
  rows: number;
  events: XEvent[];
  tokens: Token[];
  notes: Note[];
  /** Positions (0..1) of the top-level step boundaries, for the grid. */
  grid: number[];
  /** Loops until the pattern repeats (1 = every loop is the same), or null if it doesn't within 8. */
  period: number | null;
  error?: string;
}

// ---- helpers over the krill AST (its shape is documented by @strudel/mini's patternifyAST)

type Ast = any;
const num = (x: unknown): number => Number((x as { valueOf(): unknown })?.valueOf?.() ?? x);
const isRest = (s: string) => s === '~' || s === '-';

export function fraction(x: number): string {
  if (Math.abs(x - 1) < 1e-9) return 'the whole loop';
  for (let d = 2; d <= 64; d++) {
    const n = Math.round(x * d);
    if (n > 0 && Math.abs(n / d - x) < 1e-5) return `${n}/${d}`;
  }
  return x.toFixed(3);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Everything about one cycle of a mini-notation string. */
export function analyze(content: string, cycle = 0): Xray {
  const quoted = `"${content}"`;
  const base: Xray = { content, cycle, boxes: [], rows: 0, events: [], tokens: [], notes: [], grid: [], period: null };
  let ast: Ast;
  let pattern: any;
  try {
    ast = mini2ast(quoted);
    pattern = m(content, 0);
  } catch (e) {
    return { ...base, error: friendlyError(content, String((e as Error)?.message ?? e)) };
  }

  // Content coordinates are quoted coordinates minus the opening quote.
  const text = (loc: Ast) => (loc ? content.slice(loc.start.offset - 1, loc.end.offset - 1).trim() : '');
  const srcOf = (loc: Ast): [number, number] => {
    const raw = content.slice(loc.start.offset - 1, loc.end.offset - 1);
    const lead = raw.length - raw.trimStart().length;
    return [loc.start.offset - 1 + lead, loc.start.offset - 1 + raw.trimEnd().length];
  };

  // Tokens: every value atom, in source order, colored by its text.
  const tokens: Token[] = [];
  const colorIndex = new Map<string, number>();
  const valueAtoms = new Set<number>();
  const walk = (node: Ast) => {
    if (!node || typeof node !== 'object') return;
    if (node.type_ === 'atom') {
      const start = node.location_.start.offset - 1;
      const t = String(node.source_);
      valueAtoms.add(start);
      const rest = isRest(t);
      if (!rest && !colorIndex.has(t)) colorIndex.set(t, colorIndex.size);
      tokens.push({ start, end: start + t.length, text: t, rest, color: rest ? -1 : colorIndex.get(t)! });
      return;
    }
    if (node.type_ === 'element') return walk(node.source_);
    if (node.type_ === 'pattern') node.source_.forEach(walk);
  };
  walk(ast);
  tokens.sort((a, b) => a.start - b.start);

  const eventsOf = (c: number): XEvent[] =>
    pattern
      .queryArc(c, c + 1)
      .filter((h: any) => h.whole)
      .map((h: any) => {
        const locs: { start: number }[] = h.context?.locations ?? [];
        const loc = locs.find((l) => valueAtoms.has(l.start - 1));
        const v = h.value;
        return {
          from: Math.max(0, num(h.whole.begin) - c),
          to: Math.min(1, num(h.whole.end) - c),
          label: typeof v === 'object' ? JSON.stringify(v) : String(v),
          atom: loc ? loc.start - 1 : null,
          onset: h.hasOnset(),
        };
      })
      .sort((a: XEvent, b: XEvent) => a.from - b.from || (a.atom ?? 0) - (b.atom ?? 0));
  const events = eventsOf(cycle);

  // Period: the smallest k where loops 0..7 match loops k..k+7.
  const sig = (c: number) => eventsOf(c).map((e) => `${e.from.toFixed(4)}:${e.to.toFixed(4)}:${e.label}`).join('|');
  const sigs = Array.from({ length: 16 }, (_, c) => sig(c));
  let period: number | null = null;
  for (let k = 1; k <= 8 && period === null; k++) {
    if (sigs.slice(0, 8).every((s, i) => s === sigs[i + k])) period = k;
  }

  // ---- layout: nested boxes, one row per nesting level, lanes for commas
  const boxes: Box[] = [];
  const atomsIn = (node: Ast): number[] => {
    const acc: number[] = [];
    const go = (n: Ast) => {
      if (!n || typeof n !== 'object') return;
      if (n.type_ === 'atom') acc.push(n.location_.start.offset - 1);
      else if (n.type_ === 'element') go(n.source_);
      else if (n.type_ === 'pattern') n.source_.forEach(go);
    };
    go(node);
    return acc;
  };
  const playsIn = (atoms: number[], from: number, to: number) =>
    events.some((e) => e.atom !== null && atoms.includes(e.atom) && e.from < to - 1e-9 && e.to > from + 1e-9);
  const span = (a: number, b: number) => `${fraction(b - a)} of the loop`;

  /** Lays a pattern node out in [from, to); returns the last row it used. */
  const layoutPattern = (p: Ast, from: number, to: number, row: number): number => {
    const align = p.arguments_?.alignment;
    if (align === 'stack') {
      let r = row;
      for (const child of p.source_) r = layoutPattern(child, from, to, r) + 1;
      return r - 1;
    }
    if (align === 'polymeter_slowcat' || align === 'rand') {
      // One branch plays per loop: draw the one that the events say is playing.
      let last = row - 1;
      for (const lane of p.source_) {
        const options: Ast[] = align === 'rand' ? [lane] : lane.source_;
        const all = align === 'rand' ? p.source_ : options;
        const active = all.find((o: Ast) => playsIn(atomsIn(o), from, to));
        if (active) {
          last = Math.max(last, active.type_ === 'element' ? layoutElement(active, from, to, row) : layoutPattern(active, from, to, row));
        }
        if (align === 'rand') break;
      }
      return last;
    }
    if (align === 'polymeter') return row - 1;
    if (align === 'feet') {
      const w = (to - from) / p.source_.length;
      let last = row;
      p.source_.forEach((child: Ast, i: number) => (last = Math.max(last, layoutPattern(child, from + i * w, from + (i + 1) * w, row))));
      return last;
    }
    const total = p.source_.reduce((s: number, el: Ast) => s + num(el.options_?.weight ?? 1), 0) || 1;
    let x = from;
    let last = row;
    for (const el of p.source_) {
      const w = ((to - from) * num(el.options_?.weight ?? 1)) / total;
      last = Math.max(last, layoutElement(el, x, x + w, row));
      x += w;
    }
    return last;
  };

  /** Lays out the thing inside an element (no ops) in [from, to). */
  const layoutInner = (el: Ast, from: number, to: number, row: number, label: string, src: [number, number]): number => {
    const inner = el.source_;
    if (inner.type_ === 'atom') {
      const t = String(inner.source_);
      const rest = isRest(t);
      boxes.push({
        from, to, row, kind: rest ? 'rest' : 'step', label: rest ? 'rest' : t, src,
        atoms: [inner.location_.start.offset - 1],
        title: rest ? `${t} is a rest: ${span(from, to)} of silence` : `${t} plays for ${span(from, to)}`,
      });
      const played = rest || playsIn([inner.location_.start.offset - 1], from, to);
      if (!played) {
        boxes[boxes.length - 1].skipped = true;
        boxes[boxes.length - 1].title += ', but it is skipped this loop';
      }
      return row;
    }
    const align = inner.arguments_?.alignment;
    const kind: BoxKind = align === 'polymeter_slowcat' ? 'alt' : align === 'rand' ? 'random' : align === 'polymeter' ? 'poly' : 'group';
    const count = inner.source_.length;
    const title =
      kind === 'alt'
        ? `${label} plays one item per loop, taking turns`
        : kind === 'random'
          ? `${label} picks one option at random each loop`
          : kind === 'poly'
            ? `${label} steps through its items at its own speed, wrapping around`
            : align === 'stack'
              ? `${label} plays ${count} things at the same time, sharing ${span(from, to)}`
              : `${label} squeezes ${plural(inner.source_.reduce((s: number, e: Ast) => s + num(e.options_?.weight ?? 1), 0), 'step')} into ${span(from, to)}`;
    boxes.push({ from, to, row, kind, label, src, atoms: atomsIn(inner), title });
    return Math.max(row, layoutPattern(inner, from, to, row + 1));
  };

  /** Source range of an element without its operators: "[a b]" of "[a b]*2". */
  const innerRange = (el: Ast, src: [number, number]): [number, number] => {
    if (el.source_?.type_ === 'atom') return srcOf(el.source_.location_);
    const open = content[src[0]];
    const close = ({ '[': ']', '<': '>', '{': '}' } as Record<string, string>)[open];
    if (!close) return src;
    let depth = 0;
    for (let i = src[0]; i < src[1]; i++) {
      if (content[i] === open) depth++;
      else if (content[i] === close && --depth === 0) return [src[0], i + 1];
    }
    return src;
  };

  const layoutElement = (el: Ast, from: number, to: number, row: number): number => {
    const label = text(el.location_) || text(el.source_.location_);
    const src = srcOf(el.location_ ?? el.source_.location_);
    const ops: Ast[] = el.options_?.ops ?? [];
    const replicate = ops.find((o) => o.type_ === 'replicate');
    if (replicate) {
      // bd!3 is three separate steps, so draw three boxes side by side.
      const n = num(replicate.arguments_.amount) || 1;
      const w = (to - from) / n;
      let last = row;
      for (let i = 0; i < n; i++) {
        const rest = ops.filter((o) => o !== replicate);
        last = Math.max(last, layoutWithOps({ ...el, options_: { ...el.options_, ops: rest } }, from + i * w, from + (i + 1) * w, row, label, src));
      }
      return last;
    }
    return layoutWithOps(el, from, to, row, label, src);
  };

  const layoutWithOps = (el: Ast, from: number, to: number, row: number, label: string, src: [number, number]): number => {
    const op = (el.options_?.ops ?? [])[0];
    const atoms = atomsIn(el.source_);
    if (!op) return layoutInner(el, from, to, row, label, src);
    const amountAtom = op.arguments_?.amount;
    const amount = amountAtom?.type_ === 'atom' ? Number(amountAtom.source_) : NaN;
    const innerSrc = innerRange(el, src);
    const innerLabel = content.slice(innerSrc[0], innerSrc[1]);
    if (op.type_ === 'stretch' && op.arguments_.type === 'fast') {
      const ok = Number.isInteger(amount) && amount > 0 && amount <= 32;
      boxes.push({
        from, to, row, kind: 'repeat', label, src, atoms,
        title: ok ? `${label} repeats ${innerLabel} ${amount} times inside ${span(from, to)}` : `${label} speeds ${innerLabel} up`,
      });
      if (!ok) return row;
      const w = (to - from) / amount;
      let last = row;
      // A repeated [group] draws its items straight away, one copy after another, to save a row.
      const flat = el.source_.type_ === 'pattern' && (el.source_.arguments_?.alignment ?? 'fastcat') === 'fastcat';
      for (let i = 0; i < amount; i++) {
        const first = boxes.length;
        last = Math.max(
          last,
          flat
            ? layoutPattern(el.source_, from + i * w, from + (i + 1) * w, row + 1)
            : layoutInner(el, from + i * w, from + (i + 1) * w, row + 1, innerLabel, innerSrc),
        );
        boxes.slice(first).forEach((b) => b.from <= from + i * w + 1e-9 && (b.copyStart = i > 0));
      }
      return last;
    }
    if (op.type_ === 'stretch') {
      boxes.push({
        from, to, row, kind: 'slow', label, src, atoms,
        title: Number.isFinite(amount) ? `${label} stretches ${innerLabel} over ${amount} loops, so each loop plays part of it` : `${label} slows ${innerLabel} down`,
      });
      return row;
    }
    if (op.type_ === 'bjorklund') {
      const pulse = text(op.arguments_.pulse?.location_ ?? op.arguments_.pulse?.source_?.location_);
      const steps = Number(op.arguments_.step?.source_?.source_ ?? op.arguments_.step?.source_);
      boxes.push({ from, to, row, kind: 'euclid', label, src, atoms, title: `${label} spreads ${pulse} hits as evenly as possible over ${steps} slots` });
      if (!Number.isInteger(steps) || steps <= 0 || steps > 64) return row;
      const w = (to - from) / steps;
      for (let i = 0; i < steps; i++) {
        const a = from + i * w;
        const hit = events.some((e) => e.atom !== null && atoms.includes(e.atom) && e.onset && e.from >= a - 1e-9 && e.from < a + w - 1e-9);
        boxes.push({ from: a, to: a + w, row: row + 1, kind: 'slot', label: hit ? innerLabel : '·', src: innerSrc, atoms: hit ? atoms : [], hit, title: `slot ${i + 1} of ${steps}: ${hit ? 'hit' : 'empty'}` });
      }
      return row + 1;
    }
    if (op.type_ === 'degradeBy') {
      const pct = Math.round((Number(op.arguments_.amount ?? 0.5) || 0.5) * 100);
      const inner = { ...el, options_: { ...el.options_, ops: el.options_.ops.slice(1) } };
      const before = boxes.length;
      const last = layoutWithOps(inner, from, to, row, label, src);
      const top = boxes[before];
      if (top) {
        top.kind = top.kind === 'step' ? 'chance' : top.kind;
        top.title = `${label} is a coin flip: ${innerLabel} is skipped about ${pct}% of the time`;
      }
      return last;
    }
    // tail / range and anything newer: draw it as one box and let the events row show the detail.
    boxes.push({ from, to, row, kind: 'group', label, src, atoms, title: label });
    return row;
  };

  let rows = 0;
  try {
    rows = layoutPattern(ast, 0, 1, 0) + 1;
  } catch {
    rows = 0;
  }

  // Grid: the boundaries of the first row that actually splits the loop.
  let gridRow = 0;
  while (gridRow < rows && boxes.filter((b) => b.row === gridRow).length < 2) gridRow++;
  const top = gridRow < rows ? boxes.filter((b) => b.row === gridRow) : [{ from: 0, to: 1 }];
  const grid = [...new Set(top.flatMap((b) => [b.from, b.to]).map((x) => +x.toFixed(6)))].sort((a, b) => a - b);

  return { ...base, boxes, rows, events, tokens, notes: explain(ast, content, text, (el: Ast) => { const r = innerRange(el, srcOf(el.location_)); return content.slice(r[0], r[1]); }), grid, period };
}

function friendlyError(content: string, message: string): string {
  const pairs: [string, string][] = [['[', ']'], ['<', '>'], ['{', '}'], ['(', ')']];
  for (const [open, close] of pairs) {
    const opens = content.split(open).length - 1;
    const closes = content.split(close).length - 1;
    if (opens > closes) return `a ${open} isn't closed yet. Add a ${close}.`;
    if (closes > opens) return `there's a ${close} without a matching ${open}.`;
  }
  const at = message.match(/but "(.+?)" found/);
  return at ? `Strudel didn't expect "${at[1]}" there.` : message.replace(/^\[mini\] /, '').slice(0, 120);
}

/** Plain-language notes, one per mini-notation feature used, each with its first example. */
function explain(ast: Ast, content: string, text: (loc: Ast) => string, stripOps: (el: Ast) => string): Note[] {
  const notes: Note[] = [];
  const seen = new Set<string>();
  const add = (key: string, code: string, t: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    notes.push({ code, text: t });
  };

  const rootAlign = ast.arguments_?.alignment;
  if (rootAlign === 'stack') {
    add('layers', ',', `The commas make ${ast.source_.length} layers that play at the same time, like Promise.all. Each layer gets the whole loop.`);
  }
  const describeSeq = (p: Ast, where: string) => {
    if (p.arguments_?.alignment !== 'fastcat' && p.arguments_?.alignment !== undefined) return;
    const total = p.source_.reduce((s: number, el: Ast) => s + num(el.options_?.weight ?? 1), 0);
    if (total <= 1) return;
    const weighted = p.source_.some((el: Ast) => num(el.options_?.weight ?? 1) !== 1);
    add(
      'steps',
      `"${content.trim()}"`,
      weighted
        ? `${where}is split into ${total} equal slices of time. Each item gets one slice unless it says otherwise.`
        : `${where}is split into ${total} equal steps, one per item, so each step is ${fraction(1 / total)} of the loop. Add an item and every step gets shorter.`,
    );
  };
  if (rootAlign === 'stack') ast.source_.forEach((lane: Ast) => describeSeq(lane, 'Each layer '));
  else describeSeq(ast, 'The loop ');

  const visit = (node: Ast, depth: number) => {
    if (!node || typeof node !== 'object') return;
    if (node.type_ === 'pattern') {
      node.source_.forEach((c: Ast) => visit(c, depth));
      return;
    }
    if (node.type_ !== 'element') return;
    const label = text(node.location_);
    const inner = node.source_;
    for (const op of node.options_?.ops ?? []) {
      const a = op.arguments_?.amount?.source_;
      const what = stripOps(node);
      if (op.type_ === 'stretch' && op.arguments_.type === 'fast') add('fast', label, `${label} repeats ${what} ${a ?? 'n'} times inside its step, like a for loop inside one slot.`);
      if (op.type_ === 'stretch' && op.arguments_.type === 'slow') add('slow', label, `${label} stretches ${what} over ${a ?? 'n'} loops, so each loop only plays part of it.`);
      if (op.type_ === 'replicate') add('replicate', label, `${label} copies ${what} into ${op.arguments_.amount} steps, like repeating an array item.`);
      if (op.type_ === 'bjorklund') add('euclid', label, `${label} is a Euclidean rhythm: it spreads the hits as evenly as possible over the slots. Many world rhythms are built this way.`);
      if (op.type_ === 'degradeBy') add('degrade', label, `${label} is a coin flip each time: it plays about ${Math.round((Number(op.arguments_.amount ?? 0.5) || 0.5) * 100)}% of the time.`);
    }
    const w = num(node.options_?.weight ?? 1);
    const hasRep = (node.options_?.ops ?? []).some((o: Ast) => o.type_ === 'replicate');
    if (w !== 1 && !hasRep) add('weight', label, `${label} is ${w} steps long instead of 1, so the other items get less time.`);
    if (inner.type_ === 'atom') {
      if (isRest(String(inner.source_))) add('rest', String(inner.source_), `${inner.source_} is a rest: an empty step, like a null in the array. The silence is part of the rhythm.`);
      return;
    }
    const align = inner.arguments_?.alignment;
    const innerText = node.options_?.ops?.length ? stripOps(node) : label;
    if (align === 'polymeter_slowcat') {
      const n = inner.source_[0]?.source_?.length ?? 0;
      add('alt', innerText, `${innerText} plays one item per loop, taking turns, like items[loop % ${n}]. Use it for chord changes and variations.`);
    } else if (align === 'rand') {
      add('rand', innerText, `${innerText} picks one option at random each loop.`);
    } else if (align === 'polymeter') {
      add('poly', innerText, `${innerText} steps through its items at a fixed number of steps per loop, wrapping around like i % length, so it drifts against the rest.`);
    } else if (align === 'stack') {
      add('chord', innerText, `${innerText} plays its comma-separated items at the same time, in one step. That is how you make chords or layered hits.`);
    } else if (depth >= 0) {
      const count = inner.source_.reduce((s: number, e: Ast) => s + num(e.options_?.weight ?? 1), 0);
      add('group', innerText, `${innerText} is a nested array: its ${count} items share one step, so they play ${count === 2 ? 'twice' : `${count} times`} as fast.`);
    }
    visit(inner, depth + 1);
  };
  visit(ast, 0);
  if (notes.length === 0) add('single', `"${content.trim()}"`, 'One value for the whole loop. Add more items separated by spaces to split the loop into steps.');
  return notes;
}

/** Calls after the string, like .fast(2), that change its timing so the x-ray no longer matches what you hear. */
export function timingCallsAfter(code: string, s: MiniString): string[] {
  const rest = code.slice(s.end + 1);
  const stop = rest.search(/\n\s*\n|\n\s*[$A-Za-z_][\w]*\s*:\s|\n\s*\/\//);
  const chain = stop < 0 ? rest : rest.slice(0, stop);
  const found = chain.match(/\.(fast|slow|hurry|ply|rev|iter|palindrome|off|every|firstOf|lastOf|chunk|euclid\w*|struct|mask|segment|swing\w*|late|early|linger|striate|chop)\(/g) ?? [];
  return [...new Set(found.map((f) => f.slice(1, -1)))];
}
