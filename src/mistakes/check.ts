import { checkEvents, type Heard } from './listen.ts';
import { lint } from './lint.ts';
import { parseCode, visit } from './scan.ts';
import type { Known, Mistake, Spot } from './types.ts';

/** More than this at once is a wall of text. The rest shows up once these are solved. */
const MOST = 5;

export interface Review {
  mistakes: Mistake[];
  /** Runs, but makes no sound at all, for no reason that could be found. */
  silent: boolean;
}

/** Everything that is off about code that did run. */
export function review(code: string, pattern: Parameters<typeof checkEvents>[2] | undefined, known: Known): Review {
  const parsed = parseCode(code);
  if ('error' in parsed) return { mistakes: [], silent: false };
  const written = lint(code, parsed.ast, known);
  let heard: Heard = { mistakes: [], events: 1, loops: 0 };
  if (pattern) heard = checkEvents(code, parsed.ast, pattern, known);
  const overlaps = (a: Spot, b: Spot) => a.from < b.to && b.from < a.to;
  // One place, one message: what the text shows explains the silence better than the silence itself.
  const rest = heard.mistakes.filter((m) => !m.spots.some((s) => written.some((w) => w.kind !== 'layer' && w.kind !== 'solo' && w.spots.some((o) => overlaps(s, o)))));
  const mistakes = [...written, ...rest].filter((m) => m.spots.length).sort((a, b) => a.spots[0].from - b.spots[0].from);
  let masked = false;
  visit(parsed.ast, (n) => void (masked ||= n.type === 'Identifier' && ['mask', 'gain'].includes(n.name)));
  return { mistakes: mistakes.slice(0, MOST), silent: heard.events === 0 && !mistakes.length && !masked };
}
