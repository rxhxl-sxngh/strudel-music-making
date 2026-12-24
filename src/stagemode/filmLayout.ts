/*
 * Where things go in the video. The picture has a fixed size that apps expect
 * (16:9, or 9:16 from an upright phone), whatever the shape of the window, so
 * the stage is scaled to cover its part and trimmed at the edges. Pure.
 */

/** Share of the stage's height where the floor meets the sky. */
export const HORIZON = 0.6;
const COLUMN = 0.32;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FilmLayout {
  /** Where to draw the whole stage canvas. Parts of it end up outside the picture. */
  stage: Box;
  /** Where the code goes, or null without code. */
  code: Box | null;
}

export function filmSize(portrait: boolean, short: number): [number, number] {
  const long = Math.round((short * 16) / 9);
  return portrait ? [short, long] : [long, short];
}

/** `stage` is the size of the stage on screen, `inset` the part of its width the code column covers. */
export function filmLayout(W: number, H: number, stage: { w: number; h: number; inset: number }, withCode: boolean): FilmLayout {
  const portrait = H > W;
  const side = withCode && !portrait;
  const below = withCode && portrait;
  // On an upright phone the code lies over the front of the floor.
  const tall = below ? Math.min(H, Math.max(H * 0.66, (W * stage.h) / stage.w)) : H;
  const centre = side ? W * (COLUMN + (1 - COLUMN) / 2) : W / 2;
  const from = stage.inset + (stage.w - stage.inset) / 2;
  const scale = Math.max(tall / stage.h, centre / from, (W - centre) / (stage.w - from));
  const [w, h] = [stage.w * scale, stage.h * scale];
  const pad = Math.min(W, H) * 0.035;
  return {
    stage: { x: centre - from * scale, y: (tall - h) * HORIZON, w, h },
    code: side
      ? { x: pad, y: pad, w: W * COLUMN - pad * 1.5, h: H - pad * 2 }
      : below
        ? { x: pad, y: H * 0.645, w: W - pad * 2, h: H * 0.355 - pad }
        : null,
  };
}

/** A stretch of a line of code that fits the column. */
export interface CodeRow {
  from: number;
  to: number;
  /** Columns it is moved in, for the rest of a line that didn't fit. */
  indent: number;
}

/** Breaks code into rows of at most `cols` characters, at a space or before a dot where there is one. */
export function wrapCode(code: string, cols: number): CodeRow[] {
  const rows: CodeRow[] = [];
  let start = 0;
  for (const line of code.split('\n')) {
    const end = start + line.length;
    const deep = Math.min(/^ */.exec(line)![0].length + 2, cols >> 1);
    let from = start;
    let indent = 0;
    while (end - from > cols - indent) {
      let to = from + cols - indent;
      for (let i = to; i > from + (cols - indent) * 0.55; i--) {
        if (code[i - 1] === ' ' || (code[i] === '.' && /[)\]"]/.test(code[i - 1]))) {
          to = i;
          break;
        }
      }
      rows.push({ from, to, indent });
      from = to;
      indent = deep;
    }
    rows.push({ from, to: end, indent });
    start = end + 1;
  }
  return rows;
}
