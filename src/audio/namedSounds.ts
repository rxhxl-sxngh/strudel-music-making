import { parseLayers } from '../layers/parseLayers.ts';

export interface NamedSound {
  s: string;
  n: number;
  bank?: string;
}

/** The sounds written out in s("…") and sound("…"), with the .bank("…") of their layer. */
export function namedSounds(code: string): NamedSound[] {
  const found = new Map<string, NamedSound>();
  for (const { start, end } of parseLayers(code).layers) {
    const text = code.slice(start, end).replace(/^\s*\/\/.*$/gm, '');
    const bank = /\.bank\(\s*["'`](\w+)["'`]/.exec(text)?.[1];
    for (const [, , pattern] of text.matchAll(/(?<![\w$])(?:s|sound)\s*\(\s*(["'`])([\s\S]*?)\1/g)) {
      for (const [, s, n] of pattern.matchAll(/(?<![\w.*:])(\d*[A-Za-z]\w*)(?::(\d+))?/g)) {
        const sound: NamedSound = { s, n: Number(n ?? 0), ...(bank && { bank }) };
        found.set(`${bank} ${s} ${sound.n}`, sound);
      }
    }
  }
  return [...found.values()];
}
