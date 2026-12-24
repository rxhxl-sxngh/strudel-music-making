/**
 * The pure half of number scrubbing: find every number in the code that makes
 * sense to drag, and decide from its surroundings how it should behave (which
 * range, which step size, what "more" sounds like).
 *
 * This is a tolerant character scan rather than a real parse, because people
 * drag numbers in code that may not be complete yet.
 */

export interface ScrubSpec {
  /** What the number is, in plain words. */
  label: string;
  min: number;
  max: number;
  step: number;
  /** Pointer pixels per step, or per octave when `log` is set. */
  px: number;
  /** Move by ratio instead of by amount. Frequencies are heard that way. */
  log?: boolean;
  /** What the low and high ends sound like. */
  less?: string;
  more?: string;
  unit?: string;
}

export interface ScrubNumber {
  from: number;
  to: number;
  text: string;
  value: number;
  /** The function this number belongs to, or '' when there is none. */
  fn: string;
  spec: ScrubSpec;
}

const amount = (label: string, less: string, more: string, max = 1, min = 0): ScrubSpec => ({ label, min, max, step: 0.05, px: 8, less, more });
const seconds = (label: string, less: string, more: string, max: number): ScrubSpec => ({ label, min: 0, max, step: 0.01, px: 3, less, more, unit: 's' });
const hertz = (label: string, less: string, more: string): ScrubSpec => ({ label, min: 20, max: 20000, step: 10, px: 60, log: true, less, more, unit: 'Hz' });
const whole = (label: string, min: number, max: number, less?: string, more?: string): ScrubSpec => ({ label, min, max, step: 1, px: 10, less, more });

/** Maxima are chosen so a drag can't jump to something painfully loud or run away (feedback of 1 never dies out). */
const SPECS: Record<string, ScrubSpec> = {};
const define = (names: string, spec: ScrubSpec) => names.split(' ').forEach((n) => (SPECS[n] = spec));

// Lower than this and nothing of the sound is left.
define('lpf cutoff ctf lp', { ...hertz('cut everything above', 'darker, muffled', 'brighter'), min: 30 });
define('hpf hcutoff hp', hertz('cut everything below', 'full', 'thin, no bass'));
define('bpf bandf bp', hertz('keep only around', 'low band', 'high band'));
define('freq', hertz('pitch', 'lower', 'higher'));
define('lpq resonance hpq hresonance bpq bandq', whole('boost at the filter edge', 0, 30, 'smooth', 'whistly'));
define('lpenv lpe hpenv hpe bpenv bpe', whole('filter movement', -8, 8, 'closes', 'opens on each hit'));
define('lpattack lpa hpattack hpa bpattack bpa', seconds('filter opens in', 'at once', 'slowly', 4));
define('lpdecay lpd hpdecay hpd bpdecay bpd', seconds('filter closes in', 'quick pluck', 'slow sweep', 4));
define('lpsustain lps hpsustain hps bpsustain bps', amount('filter stays open', 'closes fully', 'stays open'));
define('lprelease lpr hprelease hpr bprelease bpr', seconds('filter lets go in', 'at once', 'slowly', 4));
define('gain', amount('volume', 'quieter', 'louder', 1.5));
define('velocity postgain', amount('volume', 'quieter', 'louder', 1.5));
define('pan', amount('left / right', 'left', 'right'));
define('room', amount('reverb', 'close by', 'far away', 2));
define('roomsize size sz rsize', { label: 'reverb size', min: 0, max: 12, step: 0.5, px: 10, less: 'small room', more: 'cathedral' });
define('delay', amount('echo', 'no echo', 'loud echo'));
define('delayfeedback delayfb dfb', amount('echo repeats', 'one repeat', 'many repeats', 0.9));
define('delaytime delayt dt', seconds('echo spacing', 'tight', 'wide', 2));
define('attack att', seconds('fade in', 'sharp start', 'slow swell', 4));
define('decay dec', seconds('drop after the hit', 'short, plucky', 'long', 4));
define('sustain sus', amount('held level', 'plucky', 'held'));
define('release rel', seconds('fade out', 'cuts off', 'rings on', 6));
define('shape', amount('distortion', 'clean', 'gritty', 0.9));
define('distort dist', { label: 'distortion', min: 0, max: 5, step: 0.1, px: 8, less: 'clean', more: 'gritty' });
define('distortvol distvol', amount('volume after distortion', 'quieter', 'louder'));
define('crush', whole('bits', 1, 16, 'crunchy', 'clean'));
define('coarse', whole('samples held', 1, 32, 'clean', 'crunchy'));
define('speed', { label: 'playback speed', min: -4, max: 4, step: 0.05, px: 5, less: 'slower, lower', more: 'faster, higher' });
define('begin end', amount('position in the recording', 'start', 'end'));
define('legato clip', { label: 'note length', min: 0.05, max: 4, step: 0.05, px: 8, less: 'short, separate', more: 'overlapping' });
define('swing swingBy', amount('swing', 'straight', 'late'));
define('fm fmi', { label: 'strength of the second wave', min: 0, max: 32, step: 0.5, px: 8, less: 'pure', more: 'metallic' });
define('fmh', { label: 'speed of the second wave', min: 0, max: 16, step: 0.25, px: 10, less: 'low', more: 'bell-like' });
define('vib vibrato', { label: 'vibrato speed', min: 0, max: 16, step: 0.5, px: 8, less: 'still', more: 'wobbly', unit: 'Hz' });
define('detune', amount('detune', 'thin', 'wide', 2));
define('setcpm cpm', { label: 'tempo', min: 5, max: 300, step: 1, px: 4, less: 'slower', more: 'faster' });
define('setcps cps', { label: 'tempo', min: 0.1, max: 3, step: 0.01, px: 4, less: 'slower', more: 'faster', unit: 'bars/s' });
define('fast ply hurry', whole('times faster', 1, 32, 'slower', 'faster'));
define('slow', whole('times slower', 1, 32, 'faster', 'slower'));
define('n', whole('step', -14, 35, 'lower', 'higher'));
define('note', whole('note number', 0, 127, 'lower', 'higher'));
define('octave oct', whole('octave', 0, 8, 'lower', 'higher'));
define('add sub transpose trans scaleTranspose scaleTrans strans', whole('shift', -24, 24, 'lower', 'higher'));
define('struct mask', whole('on / off', 0, 1, 'silent', 'plays'));
define('orbit cut channel', whole('channel', 0, 16));
define('segment seg iter chunk every firstOf lastOf', whole('count', 1, 64));
define('arrange', whole('bars', 1, 64, 'shorter', 'longer'));

/** How the numbers of this function behave, if it is a known one. */
export const specOf = (fn: string): ScrubSpec | undefined => (Object.hasOwn(SPECS, fn) ? SPECS[fn] : undefined);

/** Functions that only pass their numbers on, so the meaning comes from the call around them. */
const TRANSPARENT = new Set(['range', 'rangex', 'range2', 'slider', 'pure', 'seq', 'sequence', 'cat', 'slowcat', 'fastcat', 'stack', 'mini', 'pick', 'choose', 'wchoose', 'chooseCycles', 'irand']);

/** Strings where a bare number is part of a name, like the 808 in s("808:3"). */
const NAME_STRINGS = new Set(['s', 'sound', 'bank', 'chord', 'scale', 'vowel', 'mode', 'samples', 'color', 'p', 'hush', 'aliasBank']);

const OPERATORS: Record<string, ScrubSpec> = {
  '*': whole('repeats', 1, 32, 'fewer', 'more'),
  '/': whole('stretched over bars', 1, 32, 'faster', 'slower'),
  '!': whole('copies', 1, 16, 'fewer', 'more'),
  '@': whole('length in steps', 1, 16, 'shorter', 'longer'),
  '%': whole('steps per bar', 1, 32, 'slower', 'faster'),
  ':': whole('which recording', 0, 60),
  '?': amount('chance to skip', 'always plays', 'rarely plays'),
};

const EUCLID = [whole('hits', 0, 16, 'sparser', 'busier'), whole('slots', 1, 32), whole('rotation', 0, 16)];

function decimalsOf(text: string): number {
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/** Fit a spec to the literal as written: finer steps for finer numbers, and never exclude the current value. */
function fit(spec: ScrubSpec, text: string, canBeNegative: boolean): ScrubSpec {
  const value = Number(text);
  const out = { ...spec };
  if (!spec.log) {
    const fine = Math.pow(10, -decimalsOf(text));
    // .95 already sits on the .05 grid; only .93 asks for finer steps.
    const onGrid = Math.abs(value / spec.step - Math.round(value / spec.step)) < 1e-6;
    if (fine < spec.step && !onGrid) {
      out.step = spec.step === 1 ? fine : Math.max(fine, spec.step / 10);
      out.px = spec.step === 1 ? 6 : 3;
      // "1.5 times faster" may go below one, but never to zero, which would stop time.
      if (spec.step === 1 && spec.min === 1) out.min = out.step;
    }
  }
  if (!canBeNegative) out.min = Math.max(0, out.min);
  out.min = Math.min(out.min, value);
  out.max = Math.max(out.max, value);
  return out;
}

function fallback(text: string): ScrubSpec {
  const size = Math.abs(Number(text));
  if (decimalsOf(text)) return { label: '', min: 0, max: Math.max(1, size * 4), step: 0.05, px: 6 };
  if (size >= 100) return { label: '', min: 0, max: size * 8, step: size >= 1000 ? 50 : 5, px: 4 };
  return { label: '', min: 0, max: Math.max(16, size * 4), step: 1, px: 10 };
}

interface Frame {
  open: string;
  fn: string;
}

const isWord = (c: string | undefined) => c !== undefined && /[\w$]/.test(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';

/** Length of a plain decimal literal at i, or 0. Rejects 1e3, 0xff, 10n, 1..4 and names like 808bd. */
function numberLength(s: string, i: number): number {
  const m = /^(?:\d+\.\d+|\.\d+|\d+)/.exec(s.slice(i, i + 32));
  if (!m) return 0;
  const next = s[i + m[0].length];
  if (isWord(next)) return 0;
  if (next === '.' && (isDigit(s[i + m[0].length + 1]) || s[i + m[0].length + 1] === '.')) return 0;
  return m[0].length;
}

/** The function whose argument we are in, looking through grouping and pass-through calls. */
function owner(stack: Frame[]): string {
  for (let k = stack.length - 1; k >= 0; k--) {
    const { fn } = stack[k];
    if (fn && !TRANSPARENT.has(fn)) return fn;
  }
  return '';
}

export function findNumbers(code: string): ScrubNumber[] {
  const out: ScrubNumber[] = [];
  const stack: Frame[] = [];
  let word = '';
  let wordEnd = -1;
  let i = 0;

  const push = (from: number, to: number, fn: string, spec: ScrubSpec | undefined, canBeNegative: boolean) => {
    const text = code.slice(from, to);
    out.push({ from, to, text, value: Number(text), fn, spec: fit(spec ?? fallback(text), text, canBeNegative) });
  };

  while (i < code.length) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i);
      i = nl < 0 ? code.length : nl;
    } else if (c === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close < 0 ? code.length : close + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c && !(c !== '`' && code[j] === '\n')) j += code[j] === '\\' ? 2 : 1;
      const end = Math.min(j, code.length);
      // Single quotes are plain strings in Strudel, not patterns.
      if (c !== "'") scanMini(code, i + 1, end, owner(stack), push);
      i = end + 1;
    } else if (isDigit(c) || (c === '.' && isDigit(code[i + 1]) && !isWord(code[i - 1]) && code[i - 1] !== ')')) {
      const len = numberLength(code, i);
      if (!len) {
        while (i < code.length && (isWord(code[i]) || code[i] === '.')) i++;
        continue;
      }
      let before = i - 1;
      while (before >= 0 && /\s/.test(code[before])) before--;
      // A minus is part of the number only where it can't be a subtraction.
      let from = i;
      let unary = before < 0 || '(,[=:?+*{;>&|'.includes(code[before]);
      if (code[before] === '-' && before === i - 1) {
        let b = before - 1;
        while (b >= 0 && /\s/.test(code[b])) b--;
        if (b < 0 || '(,[=:?+*{;>&|'.includes(code[b])) {
          from = before;
          unary = true;
        }
      }
      const fn = owner(stack);
      const divisor = code[before] === '/';
      push(from, i + len, fn, divisor ? whole('divided by', 1, 64) : SPECS[fn], unary);
      i += len;
    } else if (isWord(c)) {
      const start = i;
      while (i < code.length && isWord(code[i])) i++;
      word = code.slice(start, i);
      wordEnd = i;
    } else {
      if (c === '(') stack.push({ open: c, fn: wordEnd === i ? word : '' });
      else if (c === '[' || c === '{') stack.push({ open: c, fn: '' });
      else if (c === ')' || c === ']' || c === '}') stack.pop();
      i++;
    }
  }
  return out;
}

interface MiniFrame {
  open: string;
  /** Operator right before the bracket, as in hh*<8 12>. */
  op: string;
  commas: number;
}

function scanMini(code: string, start: number, end: number, fn: string, push: (from: number, to: number, fn: string, spec: ScrubSpec | undefined, neg: boolean) => void) {
  const content = code.slice(start, end);
  if (content.includes('://') || content.includes('github:') || content.includes('${')) return;
  const frames: MiniFrame[] = [];
  let i = start;
  while (i < end) {
    const c = code[i];
    const prev = i > start ? code[i - 1] : ' ';
    if (isDigit(c) || (c === '.' && isDigit(code[i + 1]) && prev !== '.')) {
      const len = numberLength(code.slice(0, end), i);
      if (!len) {
        while (i < end && (isWord(code[i]) || code[i] === '.')) i++;
        continue;
      }
      const top = frames[frames.length - 1];
      let from = i;
      let sign = prev;
      if (prev === '-') {
        const b = i - 2 >= start ? code[i - 2] : ' ';
        if (/[\s[<{(,:]/.test(b)) {
          from = i - 1;
          sign = b;
        } else {
          i += len;
          continue;
        }
      }
      const to = i + len;
      i = to;
      // Part of a name: chord symbols (C^7), slash chords, sharps, 'voicing marks.
      if (/[#^'_]/.test(prev)) continue;
      const op = OPERATORS[sign] ? sign : (top?.op ?? '');
      if (op) push(from, to, fn, OPERATORS[op], false);
      else if (top?.open === '(') push(from, to, fn, EUCLID[Math.min(top.commas, 2)], false);
      else if (!NAME_STRINGS.has(fn)) push(from, to, fn, SPECS[fn], true);
    } else if (/[A-Za-z_$#^']/.test(c)) {
      while (i < end && /[\w$#^'.-]/.test(code[i])) i++;
    } else {
      if (c === '[' || c === '<' || c === '{' || c === '(') frames.push({ open: c, op: OPERATORS[prev] ? prev : '', commas: 0 });
      else if (c === ']' || c === '>' || c === '}' || c === ')') frames.pop();
      else if (c === ',' && frames.length) frames[frames.length - 1].commas++;
      i++;
    }
  }
}

function logStep(v: number): number {
  return v < 200 ? 5 : v < 1000 ? 10 : v < 5000 ? 50 : 100;
}

/** The nearest value worth writing in code, within the spec's range. */
export function tidy(value: number, spec: ScrubSpec): number {
  const v = Math.min(spec.max, Math.max(spec.min, value));
  const step = spec.log ? logStep(v) : spec.step;
  return Math.min(spec.max, Math.max(spec.min, Number((Math.round(v / step) * step).toFixed(6))));
}

/** The value after dragging `pixels` to the right of where the drag began. */
export function scrubValue(start: number, spec: ScrubSpec, pixels: number): number {
  const clamp = (v: number) => Math.min(spec.max, Math.max(spec.min, v));
  if (spec.log) {
    if (Math.abs(pixels) < 2) return start;
    const raw = Math.max(start, 20) * Math.pow(2, pixels / spec.px);
    return clamp(Math.round(raw / logStep(raw)) * logStep(raw));
  }
  const steps = Math.trunc(pixels / spec.px);
  if (!steps) return start;
  // Land on round numbers, even when the drag began between them.
  const raw = start + steps * spec.step;
  const snapped = Math.round(raw / spec.step + (steps > 0 ? -1e-6 : 1e-6)) * spec.step;
  return clamp(Number(snapped.toFixed(6)));
}

/** One keyboard step up or down. */
export function nudge(value: number, spec: ScrubSpec, direction: 1 | -1): number {
  if (!spec.log) return scrubValue(value, spec, direction * spec.px);
  return Math.min(spec.max, Math.max(spec.min, value + direction * logStep(value) * 2));
}

/** Writes a value the way the original literal was written (".5" stays without its zero). */
export function formatLike(value: number, original: string): string {
  let text = String(Number(value.toFixed(4)));
  if (/^-?\./.test(original)) text = text.replace(/^(-?)0\./, '$1.');
  return text;
}
