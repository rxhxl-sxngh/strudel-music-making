/** Sizes are percentages of the divided area. */
export interface Range {
  min: number;
  max: number;
}

const clamp = (size: number, { min, max }: Range) => Math.min(max, Math.max(min, size));

/** A size saved earlier, or null if there is none that makes sense. */
export function readSize(saved: string | null, range: Range): number | null {
  const size = saved ? Number(saved) : NaN;
  return Number.isFinite(size) ? clamp(size, range) : null;
}

/** How far `at` lies on the way from `start` to `end`. `end` may be the smaller one. */
export function percentAt(at: number, start: number, end: number, range: Range): number {
  return end === start ? range.min : clamp(((at - start) / (end - start)) * 100, range);
}

/** The size after a key press, or null if the key doesn't move this divider. */
export function step(key: string, axis: 'x' | 'y', size: number, range: Range): number | null {
  const [more, less] = axis === 'x' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowUp', 'ArrowDown'];
  if (key === more) return clamp(size + 2, range);
  if (key === less) return clamp(size - 2, range);
  if (key === 'Home') return range.min;
  if (key === 'End') return range.max;
  return null;
}
