/**
 * Works out which sound a piece of a "quoted pattern" belongs to by reading the
 * code around it, so the x-ray can use that sound's stage colour before the code
 * has been played. Once it has, the real events decide (see SoundColors below).
 */

export interface SoundGuess {
  /** The value an event from this token would carry, as far as colour is concerned. */
  s?: string;
  bank?: string;
  color?: string;
  note?: string;
}

const OPAQUE = /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?/g;
const OPEN = '([{';
const CLOSE = ')]}';

/**
 * The sound of a token in the string that starts at `quote`. Null when the code
 * doesn't say, for example a `.gain("…")` shared by several drums.
 */
export function guessSound(code: string, quote: number, token: string): SoundGuess | null {
  // Same length as the code, with strings and comments blanked so brackets can be counted.
  const plain = code.replace(OPAQUE, (c) => ' '.repeat(c.length));
  let from = quote;
  let to = quote;
  let inSound = false;
  for (let level = 0; level < 12; level++) {
    [from, to] = chainAround(plain, from, to);
    const call = (names: string) => callArgument(code, plain, from, to, names);
    const color = call('color')?.trim();
    const own = level > 0 && inSound;
    const sounds = own ? [token] : soundNames(call('s|sound'));
    if (sounds.length) {
      if (new Set(sounds).size > 1) return null;
      const bank = soundNames(call('bank'))[0];
      return { s: sounds[0], ...(bank && { bank }), ...(color && { color }) };
    }
    // Step out of the brackets this sits in, e.g. from the string in s("…") to s(…).gain(…).
    const open = enclosingOpen(plain, from);
    if (open < 0) return { note: token, ...(color && { color }) };
    const callee = plain.slice(0, open).match(/([\w$]+)\s*$/);
    inSound = level === 0 && !!callee && /^(s|sound)$/.test(callee[1]);
    from = open - (callee ? callee[0].length : 0);
    to = enclosingClose(plain, to);
  }
  return null;
}

/** Widens a range to the whole a.b().c() expression around it. */
function chainAround(plain: string, from: number, to: number): [number, number] {
  let depth = 0;
  while (from > 0) {
    const c = plain[from - 1];
    if (CLOSE.includes(c)) depth++;
    else if (OPEN.includes(c) && --depth < 0) break;
    else if (depth === 0 && (/[,;:=>]/.test(c) || statementBreak(plain, from - 1))) break;
    from--;
  }
  depth = 0;
  while (to < plain.length) {
    const c = plain[to];
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c) && --depth < 0) break;
    else if (depth === 0 && (/[,;:]/.test(c) || statementBreak(plain, to))) break;
    to++;
  }
  return [from, to];
}

/** Index of the bracket that `at` is inside, or -1 at the top level. */
function enclosingOpen(plain: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (CLOSE.includes(plain[i])) depth++;
    else if (OPEN.includes(plain[i]) && --depth < 0) return i;
  }
  return -1;
}

/** Just past the bracket that closes the one `at` is inside. */
function enclosingClose(plain: string, at: number): number {
  let depth = 0;
  for (let i = at; i < plain.length; i++) {
    if (OPEN.includes(plain[i])) depth++;
    else if (CLOSE.includes(plain[i]) && --depth < 0) return i + 1;
  }
  return plain.length;
}

/** A newline ends the statement unless the next line carries on with a dot. */
function statementBreak(plain: string, at: number): boolean {
  return plain[at] === '\n' && !/^\s*\./.test(plain.slice(at));
}

/** The string passed to one of these functions, called at the top level of the range. */
function callArgument(code: string, plain: string, from: number, to: number, names: string): string | undefined {
  const re = new RegExp(`(?<![\\w$])(?:${names})\\s*\\(`, 'g');
  re.lastIndex = from;
  for (let m = re.exec(plain); m && m.index < to; m = re.exec(plain)) {
    let depth = 0;
    for (const c of plain.slice(from, m.index)) depth += OPEN.includes(c) ? 1 : CLOSE.includes(c) ? -1 : 0;
    if (depth !== 0) continue;
    const arg = code.slice(m.index + m[0].length).match(/^\s*(["'`])([\s\S]*?)\1/);
    if (arg) return arg[2];
  }
  return undefined;
}

const soundNames = (pattern: string | undefined) => (pattern?.match(/\w+/g) ?? []).filter((w) => /[A-Za-z]/.test(w));

// ---- after the code has run

interface HapLike {
  value: any;
  context?: { locations?: { start: number; end: number }[] };
}

export interface SoundColorsHost {
  /** The colour the stage gives an event. */
  colorOf(hap: { value: any }): string;
  /** The colour of a sound that hasn't been played yet; null when the code around it doesn't tell the sound. */
  guessColor(guess: SoundGuess | null, code: string, at: number): string | null;
  /** Eval-time "start:end" id of the token now at this range, if it was in the code that last ran. */
  idAt(from: number, to: number): string | undefined;
}

/** Answers "what colour is this token on the stage?" */
export class SoundColors {
  private pattern: any = null;
  private code = '';
  private cycle = NaN;
  private haps = new Map<string, HapLike>();

  private host: SoundColorsHost;

  constructor(host: SoundColorsHost) {
    this.host = host;
  }

  /** The code that was just run, and what it produced. */
  setPattern(code: string, pattern: any) {
    this.code = code;
    this.pattern = pattern;
    this.cycle = NaN;
  }

  /** Colour of the token at [from, to) in `code`, inside the string that starts at `quote`. */
  colorAt(code: string, quote: number, from: number, to: number, cycle: number): string | null {
    const token = code.slice(from, to);
    const hap = this.played(token, from, to, cycle);
    if (hap) return this.host.colorOf(hap);
    return this.host.guessColor(guessSound(code, quote, token), code, quote);
  }

  private played(token: string, from: number, to: number, cycle: number): HapLike | undefined {
    if (!this.pattern) return undefined;
    const id = this.host.idAt(from, to);
    // A token that was retyped since the last run has a new sound, so the old event says nothing.
    if (!id || this.code.slice(...(id.split(':').map(Number) as [number, number])) !== token) return undefined;
    if (cycle !== this.cycle) {
      this.cycle = cycle;
      this.haps.clear();
      try {
        for (const hap of this.pattern.queryArc(cycle, cycle + 1) as HapLike[]) {
          for (const l of hap.context?.locations ?? []) if (!this.haps.has(`${l.start}:${l.end}`)) this.haps.set(`${l.start}:${l.end}`, hap);
        }
      } catch {
        // A pattern that can't be queried is reported by the player; guess from the code meanwhile.
      }
    }
    return this.haps.get(id);
  }
}
