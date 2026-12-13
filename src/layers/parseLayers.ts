/**
 * Finds the "layers" of a Strudel program: the parts a listener would think of
 * as separate instruments, so the panel can list, meter, mute and solo them.
 *
 * Two shapes are recognised:
 *   1. Labelled blocks at the top level:  `$: s("bd sd")`, `drums: ...`, `_lead: ...`
 *   2. The arguments of a top-level `stack(...)` call.
 * If the code has exactly one labelled block and that block is a `stack(...)`,
 * the stack's arguments are used instead, since that is where the layers are.
 *
 * Ranges are character offsets into the code. Strudel tags each event with the
 * offsets of the mini-notation strings that produced it, so an offset that falls
 * inside a layer's range tells us which layer an event came from.
 */

export interface Layer {
  /** Stable-ish identity used to keep mute/solo state across re-evaluations. */
  key: string;
  /** Display name. */
  name: string;
  /** True when the name was guessed from the code rather than written by the user. */
  nameGuessed: boolean;
  /** [start, end) offsets of the layer's code. */
  start: number;
  end: number;
  /** The layer's code, trimmed. */
  text: string;
  /** Muted in the code itself (`_name:` or `name_:`), so Strudel already silences it. */
  mutedInCode: boolean;
  /** The label, for labelled blocks. */
  label?: string;
}

export interface ParseResult {
  layers: Layer[];
  kind: 'labels' | 'stack' | 'none';
}

interface Token {
  /** Index of the char in code. */
  i: number;
  depth: number;
}

/**
 * Walks the code once, skipping strings, template literals and comments, and
 * reports structural characters together with their bracket depth.
 */
function scan(code: string, visit: (ch: string, t: Token) => void): void {
  let depth = 0;
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close === -1 ? n : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < n && code[i] !== ch) {
        if (code[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      visit(ch, { i, depth });
      depth++;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      visit(ch, { i, depth });
    } else {
      visit(ch, { i, depth });
    }
    i++;
  }
}

const LABEL_RE = /^[ \t]*([A-Za-z_$][\w$]*)[ \t]*:(?!:)/;

function findLabels(code: string): { label: string; lineStart: number; bodyStart: number }[] {
  const found: { label: string; lineStart: number; bodyStart: number }[] = [];
  const lineStartsAtDepth0 = new Set<number>();
  let atLineStart = true;
  scan(code, (ch, t) => {
    if (atLineStart && t.depth === 0 && ch !== ' ' && ch !== '\t' && ch !== '\n') {
      let ls = t.i;
      while (ls > 0 && code[ls - 1] !== '\n') ls--;
      lineStartsAtDepth0.add(ls);
    }
    if (ch === '\n') atLineStart = true;
    else if (ch !== ' ' && ch !== '\t') atLineStart = false;
  });
  for (const ls of [...lineStartsAtDepth0].sort((a, b) => a - b)) {
    const lineEnd = code.indexOf('\n', ls);
    const line = code.slice(ls, lineEnd === -1 ? code.length : lineEnd);
    const m = LABEL_RE.exec(line);
    if (!m) continue;
    // `default:` / `case x:` and similar are not Strudel labels
    if (m[1] === 'default' || m[1] === 'case') continue;
    found.push({ label: m[1], lineStart: ls, bodyStart: ls + m[0].length });
  }
  return found;
}

/** Finds the first `stack(` call at bracket depth `atDepth` inside [from, to). */
function findStack(code: string, from: number, to: number, atDepth = 0): { open: number; close: number; args: [number, number][] } | null {
  let open = -1;
  let close = -1;
  const commas: number[] = [];
  let baseDepth = 0;
  scan(code.slice(0, to), (ch, t) => {
    if (t.i < from || close !== -1) return;
    if (open === -1) {
      if (ch === '(' && t.depth === atDepth && code.slice(Math.max(0, t.i - 5), t.i) === 'stack') {
        const before = code[t.i - 6];
        if (before === undefined || !/[\w$.]/.test(before)) {
          open = t.i;
          baseDepth = t.depth;
        }
      }
      return;
    }
    if (ch === ',' && t.depth === baseDepth + 1) commas.push(t.i);
    if (ch === ')' && t.depth === baseDepth) close = t.i;
  });
  if (open === -1 || close === -1) return null;
  const bounds = [open, ...commas, close];
  const args: [number, number][] = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    let start = bounds[k] + 1;
    // A comment after the comma on the same line names the previous argument, not this one.
    const lineEnd = code.indexOf('\n', start);
    if (lineEnd !== -1 && lineEnd < bounds[k + 1] && /^\s*\/\/[^\n]*$/.test(code.slice(start, lineEnd))) start = lineEnd + 1;
    args.push([start, bounds[k + 1]]);
  }
  return { open, close, args };
}

function trimRange(code: string, start: number, end: number): [number, number] {
  while (start < end && /\s/.test(code[start])) start++;
  while (end > start && /\s/.test(code[end - 1])) end--;
  return [start, end];
}

/** Code with comments blanked out (same length), so offsets stay valid. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

const DRUMS = new Set(['bd', 'sd', 'hh', 'oh', 'ch', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr', 'rd', 'sh', 'cb', 'tb', 'perc', 'misc', 'fx']);

/** Guesses a readable name from a layer's code. Exported for tests. */
export function guessName(text: string): string | null {
  const code = stripComments(text);
  const soundCall = /\b(?:s|sound)\(\s*["'`]([^"'`]*)["'`]/.exec(code);
  const noteCall = /\b(?:note|n|freq)\(/.test(code);
  const chordCall = /\.voicings?\(|\bchord\(/.test(code);
  const words = (str: string) =>
    [...new Set(str.split(/[^A-Za-z0-9_]+/).filter((w) => w && !/^\d/.test(w) && w !== '_'))].filter(
      (w) => !['x', 'X'].includes(w),
    );
  if (soundCall) {
    const names = words(soundCall[1].replace(/:\d+/g, ''));
    if (names.length) {
      const allDrums = names.every((w) => DRUMS.has(w));
      const shown = names.slice(0, 3).join(' ') + (names.length > 3 ? ' …' : '');
      if (noteCall) return chordCall ? `chords (${shown})` : `${shown} melody`;
      return allDrums && names.length > 1 ? `drums (${shown})` : shown;
    }
  }
  if (chordCall) return 'chords';
  if (noteCall) {
    const bass = /\.(?:s|sound)\(\s*["'`][^"'`]*bass/i.test(code) || /\boctave\(\s*[12]\b|[a-g][#b]?[12]\b/i.test(code);
    return bass ? 'bass' : 'melody';
  }
  return null;
}

function commentName(code: string, start: number, end: number, anchor = start): string | null {
  // A comment right after the layer on the same line: `s("bd"), // drums`
  const lineEnd = code.indexOf('\n', end);
  const tail = code.slice(end, lineEnd === -1 ? code.length : lineEnd);
  const trailing = /^\s*,?\s*\/\/\s*(.+?)\s*$/.exec(tail);
  if (trailing) return trailing[1];
  // A comment on its own line at the very start of the layer: `// drums\n s("bd")`
  const leading = /^\s*\/\/\s*(.+?)\s*\n/.exec(code.slice(start, end));
  if (leading) return leading[1];
  // A comment on its own line just before the layer (or its label).
  let ls = anchor;
  while (ls > 0 && code[ls - 1] !== '\n') ls--;
  if (code.slice(ls, anchor).trim() === '') {
    const prevEnd = ls - 1;
    if (prevEnd > 0) {
      let ps = prevEnd;
      while (ps > 0 && code[ps - 1] !== '\n') ps--;
      const prev = /^\s*\/\/\s*(.+?)\s*$/.exec(code.slice(ps, prevEnd));
      if (prev) return prev[1];
    }
  }
  return null;
}

function makeLayer(code: string, start: number, end: number, index: number, label?: string, anchor?: number): Layer {
  const [s, e] = trimRange(code, start, end);
  const text = code.slice(s, e);
  const mutedInCode = !!label && label.length > 1 && (label.startsWith('_') || label.endsWith('_'));
  const cleanLabel = label?.replace(/^_+|_+$/g, '');
  let name: string | null = null;
  let nameGuessed = false;
  if (cleanLabel && cleanLabel !== '$' && !/^S?\$$/.test(cleanLabel)) {
    name = cleanLabel;
  } else {
    name = commentName(code, s, e, anchor ?? s);
    if (!name) {
      name = guessName(text);
      nameGuessed = true;
    }
  }
  if (!name) name = `layer ${index + 1}`;
  return { key: '', name, nameGuessed, start: s, end: e, text, mutedInCode, label };
}

function assignKeys(layers: Layer[]): Layer[] {
  const seen = new Map<string, number>();
  for (const l of layers) {
    const base = l.label && !/^[_S]?\$_?$/.test(l.label) ? `label:${l.label.replace(/^_+|_+$/g, '')}` : `name:${l.name}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    l.key = n ? `${base}#${n}` : base;
  }
  return layers;
}

export function parseLayers(code: string): ParseResult {
  const labels = findLabels(code);
  if (labels.length) {
    if (labels.length === 1) {
      const st = findStack(code, labels[0].bodyStart, code.length, 0);
      if (st) {
        return {
          kind: 'stack',
          layers: assignKeys(st.args.map(([a, b], i) => makeLayer(code, a, b, i)).filter((l) => l.text)),
        };
      }
    }
    const layers = labels.map((l, i) => {
      const end = i + 1 < labels.length ? labels[i + 1].lineStart : code.length;
      return makeLayer(code, l.bodyStart, end, i, l.label, l.lineStart);
    });
    return { kind: 'labels', layers: assignKeys(layers) };
  }
  const st = findStack(code, 0, code.length, 0);
  if (st) {
    return {
      kind: 'stack',
      layers: assignKeys(st.args.map(([a, b], i) => makeLayer(code, a, b, i)).filter((l) => l.text)),
    };
  }
  return { kind: 'none', layers: [] };
}

/** Index of the layer whose range contains `offset`, or -1. */
export function layerAt(layers: Layer[], offset: number): number {
  for (let i = 0; i < layers.length; i++) {
    if (offset >= layers[i].start && offset < layers[i].end) return i;
  }
  return -1;
}
