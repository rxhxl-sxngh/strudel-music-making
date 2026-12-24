/**
 * The song line: one comment that names a song's sections and their lengths,
 *
 *   // song: Intro 16, Build 8, Drop 16
 *
 * Arrange writes it next to its masks, because `<1!16 0!8>` has no room for a
 * name. The song map reads it back.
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

/** The code with its song line set to these sections, replacing an earlier one. */
export function withSongLine(code: string, sections: { name: string; bars: number }[]): string {
  const line = `// song: ${sections.map((s) => `${s.name.replace(/[,\n]/g, ' ')} ${s.bars}`).join(', ')}`;
  if (LINE.test(code)) return code.replace(LINE, () => line);
  // A comment right above a `$:` block names that block, so keep a blank line between them.
  const gap = /^\s*[A-Za-z_$][\w$]*\s*:/.test(code) ? '\n\n' : '\n';
  return line + gap + code;
}
