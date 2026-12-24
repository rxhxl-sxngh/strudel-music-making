import type { HitList, LinkHap } from '../codelink';

/** What a stage view needs from the app: lanes, colours, the spotlight, and where to report what it drew. */
export interface ViewKit {
  /** The row a sound belongs to, the same one in every view. */
  laneOf(hap: Hap): number;
  laneNames(): string[];
  colorOf(hap: Hap, lightness?: number): string;
  emphasisOf(hap: Hap): 'focus' | 'dim' | null;
  /** Strokes the current path the way every view outlines a spotlighted note. */
  spotlight(ctx: CanvasRenderingContext2D, dpr: number, stroke: () => void): void;
  midiOf(hap: Hap): number | null;
  /** A short name for one note, e.g. `bd` or `sawtooth E3`. */
  labelOf(hap: Hap): string;
  hits: HitList;
}

export const begin = (hap: Hap) => (hap.whole ?? hap.part).begin.valueOf();
export const end = (hap: Hap) => (hap.whole ?? hap.part).end.valueOf();
export const asLink = (hap: Hap) => hap as unknown as LinkHap;
export const DIM = 0.14;
export const MONO = 'ui-monospace, monospace';
