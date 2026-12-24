import type { HitList, LinkHap } from '../codelink';

/** What a stage view needs from the app: lanes, colours, the spotlight, and where to report what it drew. */
export interface ViewKit {
  /** Makes room for these events. Returns the rows from top to bottom, the same ones in every view. */
  fit(haps: Hap[]): { id: string; name: string }[];
  /** The id of the row an event belongs to. */
  rowOf(hap: Hap): string;
  /** Set its width (CSS pixels) in a view with names at the left edge, so overlays stay clear of them. */
  labelColumn: { width: number };
  colorOf(hap: Hap, lightness?: number): string;
  emphasisOf(hap: Hap): 'focus' | 'dim' | null;
  /** Strokes the current path the way every view outlines a spotlighted note. */
  spotlight(ctx: CanvasRenderingContext2D, dpr: number, stroke: () => void): void;
  midiOf(hap: Hap): number | null;
  /** A short name for one note, e.g. `bd` or `bass E3`. */
  labelOf(hap: Hap): string;
  hits: HitList;
}

export const begin = (hap: Hap) => (hap.whole ?? hap.part).begin.valueOf();
export const end = (hap: Hap) => (hap.whole ?? hap.part).end.valueOf();
export const asLink = (hap: Hap) => hap as unknown as LinkHap;
export const DIM = 0.14;
export const MONO = 'ui-monospace, monospace';
