/** Cycles looked at to find the key and what each layer plays. */
const LISTEN_CYCLES = 8;

interface QueryablePattern {
  queryArc(begin: number, end: number): Hap[];
}

/** The first cycles of a freshly evaluated pattern, for finding its key and roles. */
export function previewHaps(pattern: QueryablePattern): Hap[] {
  try {
    return pattern.queryArc(0, LISTEN_CYCLES).filter((h) => h.whole && h.hasOnset());
  } catch {
    return [];
  }
}
