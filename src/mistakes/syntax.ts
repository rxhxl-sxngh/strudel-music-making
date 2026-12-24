import { withoutComments } from '../key/songKey.ts';
import { parseCode, scan, type Scan } from './scan.ts';
import { applyChanges, type Change, type Fix, type Known, type Mistake, type Spot } from './types.ts';

/*
 * Code that isn't valid JavaScript. The parser says where it got stuck, which
 * is often past the real mistake, so this looks around that place for the
 * slips people make in pattern code.
 */

/** Functions a layer starts with. After one of these, `s("bd") s("hh")` lacks a comma, not a dot. */
export const STARTERS = new Set(['s', 'sound', 'note', 'n', 'chord', 'stack', 'cat', 'seq', 'sequence', 'arrange', 'silence', 'freq']);
/** Functions that take several patterns. */
const COMBINERS = new Set(['stack', 'cat', 'slowcat', 'fastcat', 'seq', 'sequence', 'overlay', 'randcat', 'timeCat', 'arrange', 'polymeter', 'polyrhythm']);
/** Functions whose first value is written in quotes. */
const QUOTED = new Set(['s', 'sound', 'note', 'n', 'chord', 'struct', 'mask', 'bank', 'scale']);

interface Finding {
  spot: Spot;
  text: string;
  fix?: Fix;
}

/** Offer an edit only if the parser gets further with it. */
function helps(code: string, pos: number, changes: Change[]): boolean {
  const result = parseCode(applyChanges(code, changes));
  if ('ast' in result) return true;
  const shift = changes.reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);
  return result.error.pos > pos + Math.max(0, shift);
}

/** Null when the code is valid. */
export function explainSyntax(code: string, known: Known): Mistake | null {
  const result = parseCode(code);
  if ('ast' in result) return null;
  const { pos, message } = result.error;
  const found = describe(code, Math.min(pos, code.length), message, known);
  const fixes = found.fix && helps(code, pos, found.fix.changes) ? [found.fix] : [];
  return { kind: 'syntax', stops: true, spots: [found.spot], text: found.text, fixes };
}

const insert = (at: number, text: string, label = `Add ${text}`): Fix => ({ label, changes: [{ from: at, to: at, insert: text }] });
const replace = (from: number, to: number, text: string, label = `Change to ${text}`): Fix => ({ label, changes: [{ from, to, insert: text }] });
const remove = (from: number, to: number, what: string): Fix => ({ label: `Remove ${what}`, changes: [{ from, to, insert: '' }] });

function describe(code: string, pos: number, message: string, known: Known): Finding {
  const lineStart = code.lastIndexOf('\n', pos - 1) + 1;
  const lineEnd = (code.indexOf('\n', pos) + 1 || code.length + 1) - 1;
  const line = code.slice(lineStart, lineEnd);
  const char = String.fromCodePoint(code.codePointAt(pos) ?? 32);

  return (
    curlyQuotes(code, char, pos) ??
    (/^Unterminated (string|template)/.test(message) ? openString(code, pos, lineEnd) : null) ??
    layerName(line, lineStart, pos) ??
    mixedQuotes(code, pos) ??
    (/^Unexpected character/.test(message) ? describeCharacter(code, char, pos, lineStart, lineEnd) : describeToken(code, pos, message, known, line, lineStart))
  );
}

function curlyQuotes(code: string, char: string, pos: number): Finding | null {
  if (!'“”„‘’'.includes(char)) return null;
  const changes: Change[] = [];
  const plain = withoutComments(code);
  for (const m of plain.matchAll(/[“”„‘’]/g)) changes.push({ from: m.index, to: m.index + 1, insert: '“”„'.includes(m[0]) ? '"' : "'" });
  return { spot: { from: pos, to: pos + 1 }, text: `These are curly quotes, the kind a text editor or chat app makes. Code needs straight ones: \`"\`.`, fix: { label: 'Straighten the quotes', changes } };
}

function openString(code: string, pos: number, lineEnd: number): Finding {
  const quote = code[pos];
  const other = quote === '"' ? "'" : '"';
  const rest = code.slice(pos + 1, lineEnd);
  if (quote === '`') return { spot: { from: pos, to: pos + 1 }, text: 'This backtick starts a pattern that is never closed. Put another one where it ends.' };

  // note("c3 e3') : closed with the other kind.
  const wrong = rest.indexOf(other);
  if (wrong >= 0 && /^\s*[),]/.test(rest.slice(wrong + 1))) {
    const at = pos + 1 + wrong;
    // Patterns need double quotes, so prefer those whichever end has them.
    const fix = quote === '"' ? replace(at, at + 1, '"') : replace(pos, pos + 1, '"');
    return { spot: { from: pos, to: at + 1 }, text: `This starts with \`${quote}\` and ends with \`${other}\`. Both ends have to be the same, and patterns use \`"\`.`, fix };
  }

  // The first ) that closes more than the string itself opens is where the string must have ended.
  let depth = 0;
  let end = -1;
  for (let i = 0; i < rest.length && end < 0; i++) {
    if (rest[i] === '(') depth++;
    else if (rest[i] === ')' && depth-- === 0) end = i;
  }
  const next = code.slice(lineEnd + 1);
  const closing = next.indexOf(quote);
  if (end < 0 && closing >= 0 && !/[(:]/.test(next.slice(0, closing).replace(/\([\d\s,]*\)|:\d/g, ''))) {
    const to = lineEnd + 1 + closing;
    return {
      spot: { from: pos, to: lineEnd },
      text: 'A pattern in double quotes has to stay on one line. To spread it over several, use backticks at both ends.',
      fix: { label: 'Use backticks', changes: [{ from: pos, to: pos + 1, insert: '`' }, { from: to, to: to + 1, insert: '`' }] },
    };
  }
  const text = `This \`${quote}\` opens a pattern that is never closed. Put another \`${quote}\` where the pattern ends.`;
  if (end >= 0) return { spot: { from: pos, to: pos + 1 + end }, text, fix: insert(pos + 1 + end, quote) };
  const at = pos + 1 + rest.trimEnd().length;
  const missing = quote + ')'.repeat(scan(code, pos).open.filter((b) => b.char === '(').length);
  return { spot: { from: pos, to: Math.max(pos + 1, at) }, text, fix: insert(at, missing) };
}

const RESERVED = /^(break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|finally|for|function|if|import|in|instanceof|let|new|null|return|super|switch|this|throw|true|false|try|typeof|var|void|while|with|yield|enum|await|static)$/;

/** The part before the colon: `hi-hat: s("hh")`. */
function layerName(line: string, lineStart: number, pos: number): Finding | null {
  const m = /^(\s*)([^\s:"'`()[\]{}.,;/][^:"'`()[\]{}.,;/]*?)\s*:(?!:)/.exec(line);
  if (m) {
    const from = lineStart + m[1].length;
    const to = from + m[2].length;
    if (pos <= to + 1 && !/^[A-Za-z_$][\w$]*$/.test(m[2])) {
      const words = m[2].split(/[^\w$]+/).filter(Boolean).join('_') || 'layer';
      const name = /^\d/.test(words) ? `part${words}` : words;
      return { spot: { from, to }, text: `\`${m[2]}\` can't be a layer's name. Names are one word made of letters, digits and _, starting with a letter.`, fix: replace(from, to, name) };
    }
    if (pos <= to + 1 && RESERVED.test(m[2])) {
      return { spot: { from, to }, text: `\`${m[2]}\` already means something in JavaScript, so it can't name a layer.`, fix: replace(from, to, `${m[2]}1`) };
    }
  }
  // `$ s("bd")` or `drums s("bd")`
  const colon = /^(\s*)([A-Za-z_$][\w$]*)(\s+)(s|sound|note|n|chord|stack)\s*\(/.exec(line);
  if (colon && !RESERVED.test(colon[2])) {
    const from = lineStart + colon[1].length;
    const to = from + colon[2].length;
    if (pos === to + colon[3].length) return { spot: { from, to }, text: `A layer's name needs a colon after it: \`${colon[2]}: ${colon[4]}(...)\`.`, fix: insert(to, ':', 'Add the :') };
  }
  return null;
}

/** note("c3').s("saw") : the string runs on to the next " and everything after it is inside out. */
function mixedQuotes(code: string, pos: number): Finding | null {
  for (const { from, to } of scan(code, pos).strings) {
    const quote = code[from];
    if (quote === '`' || code.lastIndexOf('\n', pos - 1) > from) continue;
    const m = /["']\s*\)/.exec(code.slice(from + 1, to - 1));
    if (!m || m[0][0] === quote) continue;
    const at = from + 1 + m.index;
    const fix = quote === '"' ? replace(at, at + 1, '"') : replace(from, from + 1, '"');
    return { spot: { from, to: at + 1 }, text: `This starts with \`${quote}\` and ends with \`${m[0][0]}\`. Both ends have to be the same, and patterns use \`"\`.`, fix };
  }
  return null;
}

function describeCharacter(code: string, char: string, pos: number, lineStart: number, lineEnd: number): Finding {
  // Acorn reads # as the start of a private name and complains about what follows it.
  const hash = code[pos] === '#' ? pos : code[pos - 1] === '#' ? pos - 1 : -1;
  if (hash >= 0) {
    const comment = !code.slice(lineStart, hash).trim();
    return comment
      ? { spot: { from: hash, to: lineEnd }, text: 'Comments start with `//` here, not `#`.', fix: replace(hash, hash + 1, '//') }
      : { spot: { from: hash, to: hash + 1 }, text: '`#` only works inside a pattern, as in `"c#3"`. A pattern needs quotes around it.' };
  }
  return { spot: { from: pos, to: pos + char.length }, text: `\`${char}\` can't be used here. Outside of quotes, only code is allowed.`, fix: remove(pos, pos + char.length, char) };
}

function describeToken(code: string, pos: number, message: string, known: Known, line: string, lineStart: number): Finding {
  const before = scan(code, pos);
  const prevAt = before.lastEnd - 1;
  const prev = code[prevAt] ?? '';
  const token = /^(?:[A-Za-z_$][\w$]*|\d[\w.]*|"[^"\n]*"?|'[^'\n]*'?|\S)/.exec(code.slice(pos))?.[0] ?? '';
  const here: Spot = token ? { from: pos, to: pos + token.length } : { from: Math.max(0, prevAt), to: prevAt + 1 };
  const inside = before.open.at(-1);
  const callee = inside?.char === '(' ? /([\w$]+)\s*$/.exec(code.slice(0, inside.at))?.[1] : undefined;
  const newLine = code.slice(before.lastEnd, pos).includes('\n');

  const number = /^Identifier directly after number/.test(message) && /(\d[\d.]*)([A-Za-z]\w*)/.exec(line.slice(Math.max(0, line.slice(0, pos - lineStart).search(/[\d.]+$/))));
  if (number) {
    return { spot: { from: pos, to: pos + number[2].length }, text: `Write just the number, without \`${number[2]}\`. Every function has one fixed unit.`, fix: remove(pos, pos + number[2].length, number[2]) };
  }
  const twice = /^Identifier '(.+)' has already been declared/.exec(message);
  if (twice) return { spot: { from: pos, to: pos + twice[1].length }, text: `The name \`${twice[1]}\` is already taken further up. Give this one another name.` };

  if (token === '.' && prev === ';') {
    return { spot: { from: prevAt, to: prevAt + 1 }, text: 'This `;` ends the layer, so what comes after it hangs loose. Leave it out to keep chaining.', fix: remove(prevAt, prevAt + 1, 'the ;') };
  }
  if (token === '.' && prev === '.') return { spot: { from: prevAt, to: pos + 1 }, text: 'One dot is enough between two functions.', fix: remove(pos, pos + 1, 'a dot') };
  if (prev === '.') return { spot: { from: prevAt, to: prevAt + 1 }, text: 'This dot should be followed by a function, like `.lpf(800)`.', fix: remove(prevAt, prevAt + 1, 'the dot') };
  if (!token && prev === ':' ) return { spot: here, text: 'This layer is still empty. Write a pattern after the colon, like `s("bd*4")`.', fix: insert(prevAt + 1, ' s("bd*4")', 'Add s("bd*4")') };

  if (')]}'.includes(token) && token) {
    const pair = { ')': '(', ']': '[', '}': '{' }[token]!;
    if (!inside) return { spot: here, text: `This \`${token}\` closes nothing: there is one more \`${token}\` than \`${pair}\`.`, fix: remove(pos, pos + 1, `the ${token}`) };
    if (inside.char !== pair) {
      const right = { '(': ')', '[': ']', '{': '}' }[inside.char]!;
      return { spot: here, text: `This closes a \`${inside.char}\`, so it has to be \`${right}\`, not \`${token}\`.`, fix: replace(pos, pos + 1, right) };
    }
  }

  const word = /^[A-Za-z_$]/.test(token);
  const afterValue = /[)"'`\]\w]/.test(prev);

  // s(bd sd): a pattern without its quotes.
  if (inside && callee && QUOTED.has(callee) && !/["'`]/.test(code.slice(inside.at + 1, inside.at + 2))) {
    const lineRest = code.slice(inside.at + 1).split('\n')[0];
    const close = lineRest.lastIndexOf(')') < 0 ? -1 : unquotedEnd(lineRest);
    if (close > 0) {
      const from = inside.at + 1;
      return {
        spot: { from, to: from + close },
        text: `Patterns go in double quotes: \`${callee}("${lineRest.slice(0, close).trim()}")\`.`,
        fix: { label: 'Add the quotes', changes: [{ from, to: from, insert: '"' }, { from: from + close, to: from + close, insert: '"' }] },
      };
    }
  }

  if (!newLine && afterValue && token) {
    if (/^["']/.test(token) && /["']/.test(prev)) {
      return { spot: { from: prevAt, to: pos + 1 }, text: 'Two patterns in a row. Steps that play one after another go in one pair of quotes.', fix: replace(prevAt, pos + 1, ' ', 'Join them') };
    }
    if (/^["'`]/.test(token) && /[\w$]/.test(prev)) {
      const name = /([\w$]+)$/.exec(code.slice(0, prevAt + 1))?.[1] ?? '';
      return { spot: { from: prevAt + 1 - name.length, to: pos + token.length }, text: `A function needs round brackets around what you give it: \`${name}(${token})\`.`, fix: { label: 'Add ( )', changes: [{ from: prevAt + 1, to: pos, insert: '(' }, { from: pos + token.length, to: pos + token.length, insert: ')' }] } };
    }
    if (token === ':' && /["']/.test(prev)) return { spot: here, text: 'The `:` for picking a variation belongs inside the quotes, like `"bd:3"`.' };
    if (word && callee && COMBINERS.has(callee) && STARTERS.has(token)) {
      return { spot: here, text: `\`${callee}\` needs a comma between its layers.`, fix: insert(prevAt + 1, ',', 'Add the comma') };
    }
    if (word && known.isMethod(token)) {
      if (inside && prev !== ')' && callee && !COMBINERS.has(callee)) {
        return { spot: { from: inside.at, to: inside.at + 1 }, text: `The \`(\` of \`${callee}\` has to close before \`${token}\` starts.`, fix: replace(prevAt + 1, pos, ').', 'Add ).') };
      }
      return { spot: here, text: `Functions are chained with a dot: \`.${token}(...)\`.`, fix: replace(prevAt + 1, pos, '.', 'Add the dot') };
    }
    if (/^\d/.test(token) && /[\d.]/.test(prev)) {
      const from = inside ? inside.at + 1 : pos;
      const close = inside ? unquotedEnd(code.slice(from).split('\n')[0]) : -1;
      return {
        spot: { from, to: Math.max(from + 1, close > 0 ? from + close : pos + token.length) },
        text: 'Several values in a row are a pattern, and patterns go in double quotes.',
        fix: close > 0 ? { label: 'Add the quotes', changes: [{ from, to: from, insert: '"' }, { from: from + close, to: from + close, insert: '"' }] } : undefined,
      };
    }
  }

  if (inside && (newLine || !token || token === ';' || token === ':')) return neverClosed(code, inside, before, token, callee, newLine);

  if (!token) return { spot: here, text: 'The code stops in the middle of something. The last line looks unfinished.' };
  return { spot: here, text: `The code stops making sense at \`${token}\`. Look just before it: a comma, a dot or a bracket is probably missing.` };
}

/** Where the unquoted pattern at the start of `text` ends: at the bracket that closes the call. */
function unquotedEnd(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (/["'`.]/.test(text[i]) && !/\d/.test(text[i + 1] ?? '')) return -1;
    if (text[i] === '(') depth++;
    if (text[i] === ')' && depth-- === 0) return i;
  }
  return -1;
}

function neverClosed(code: string, inside: Scan['open'][number], before: Scan, token: string, callee: string | undefined, newLine: boolean): Finding {
  const right = { '(': ')', '[': ']', '{': '}' }[inside.char]!;
  const spot = { from: callee ? inside.at - callee.length : inside.at, to: inside.at + 1 };
  if (callee && COMBINERS.has(callee) && newLine && STARTERS.has(token) && /^\s*\(/.test(code.slice(before.lastEnd).trimStart().slice(token.length))) {
    return { spot: { from: before.lastEnd - 1, to: before.lastEnd }, text: `\`${callee}\` needs a comma between its layers.`, fix: insert(before.lastEnd, ',', 'Add the comma') };
  }
  const text = `This \`${inside.char}\` is never closed. Put a \`${right}\` where ${callee ? `\`${callee}\`` : 'it'} ends.`;
  // s("bd".gain(.5): the bracket belongs right after the string.
  const early = /^\(\s*("[^"\n]*"|'[^'\n]*'|[\d.]+)\s*(?=\.[A-Za-z])/.exec(code.slice(inside.at));
  let end = before.lastEnd;
  // `stack(a, b` followed by `drums: ...`: the label's name was read as part of the call.
  if (token === ':') end = scan(code, code.lastIndexOf('\n', end - 1) + 1).lastEnd;
  return { spot, text, fix: insert(early ? inside.at + early[0].trimEnd().length : end, right) };
}
