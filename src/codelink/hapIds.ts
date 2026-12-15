/** The slice of a Strudel hap that code linking needs. */
export interface LinkHap {
  whole?: { begin: { valueOf(): number }; end: { valueOf(): number } } | null;
  value: unknown;
  context?: { locations?: { start: number; end: number }[] };
}

/** Eval-time "start:end" ids of the mini-notation tokens that produced a hap. */
export function idsOf(hap: LinkHap): string[] {
  const locs = hap.context?.locations;
  if (!locs?.length) return [];
  return locs.map((l) => `${l.start}:${l.end}`);
}
