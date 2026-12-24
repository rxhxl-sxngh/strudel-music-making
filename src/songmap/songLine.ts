import type { Change } from '../sounds/insert.ts';

/**
 * The song line: one comment that names a song's sections and their lengths,
 *
 *   // song: Intro 16, Build 8, Drop 16
 *
 * The timeline writes it next to its masks, because `<1!16 0!8>` has no room
 * for a name, and reads it back.
 */

export interface NamedSection {
  name: string;
  bars: number;
  /** Range of the entry in the code. */
  src: [number, number];
}

const LINE = /^[ \t]*\/\/[ \t]*song:[ \t]*(.+?)[ \t]*$/m;
const ENTRY = /^(.*\S)\s+(\d+)$/;

/** The sections named by the code's song line, or null if there is none that reads as one. */
export function parseSongLine(code: string): NamedSection[] | null {
  const m = LINE.exec(code);
  if (!m) return null;
  let at = m.index + m[0].indexOf(m[1], m[0].indexOf('song:') + 5);
  const out: NamedSection[] = [];
  for (const part of m[1].split(',')) {
    const text = part.trim();
    const entry = ENTRY.exec(text);
    if (!entry || Number(entry[2]) < 1) return null;
    const from = at + part.indexOf(text);
    out.push({ name: entry[1], bars: Number(entry[2]), src: [from, from + text.length] });
    at += part.length + 1;
  }
  return out;
}

/** The edit that sets the song line to these sections, or null if it says that already. */
export function songLineChange(code: string, sections: { name: string; bars: number }[]): Change | null {
  const line = `// song: ${sections.map((s) => `${s.name.replace(/[,\n]/g, ' ')} ${s.bars}`).join(', ')}`;
  const old = LINE.exec(code);
  if (old) return old[0] === line ? null : { from: old.index, to: old.index + old[0].length, insert: line };
  // A comment right above a `$:` block names that block, so keep a blank line between them.
  const gap = /^\s*[A-Za-z_$][\w$]*\s*:/.test(code) ? '\n\n' : '\n';
  return { from: 0, to: 0, insert: line + gap };
}
