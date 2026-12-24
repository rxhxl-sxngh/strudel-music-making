import { parse } from 'acorn';

/** What a variable at the top of the song holds, as offsets into the code. */
export type Range = [number, number];

/** `const drums = s("bd*4")` and the like, by name. Empty while the code doesn't parse. */
export function variablesIn(code: string): Map<string, Range> {
  const found = new Map<string, Range>();
  if (!/\b(?:const|let|var)\b/.test(code)) return found;
  let body: any[];
  try {
    body = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true }).body;
  } catch {
    return found;
  }
  for (const st of body) {
    if (st.type !== 'VariableDeclaration') continue;
    for (const d of st.declarations) if (d.id.type === 'Identifier' && d.init) found.set(d.id.name, [d.init.start, d.init.end]);
  }
  return found;
}

/** Code with comments and the text inside quotes blanked out (same length), so only names and symbols are left. */
const bare = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g, (m) => m.replace(/[^\n]/g, ' '));

/** The code of every variable that a stretch of code uses, and of those that they use. */
export function usedIn(code: string, [start, end]: Range, variables: Map<string, Range>): Range[] {
  if (!variables.size) return [];
  const text = bare(code);
  const seen = new Set<string>();
  const out: Range[] = [];
  const look = (from: number, to: number) => {
    for (const [name] of text.slice(from, to).matchAll(/(?<![\w$.]|\.\s)[A-Za-z_$][\w$]*/g)) {
      const range = variables.get(name);
      if (!range || seen.has(name)) continue;
      seen.add(name);
      out.push(range);
      look(...range);
    }
  };
  look(start, end);
  return out;
}
