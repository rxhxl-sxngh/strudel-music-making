/** The parts of Strudel's scheduler that say where in the song it is. */
interface Scheduler {
  started: boolean;
  pattern?: { queryArc(begin: number, end: number): Hap[] };
  checkpoint: { cycles: number | Fractionish; seconds: number };
  lastBegin: number;
  lastEnd: number;
  now(): number;
}

interface Drawer {
  visibleHaps: Hap[];
  lastFrame: number | null;
  drawTime: [number, number];
  invalidate(scheduler?: unknown): void;
}

/**
 * Moves playback to a bar. Strudel has no seek of its own, but its scheduler
 * only knows where it is from three counters, so moving them all by the same
 * whole number of bars jumps without losing the beat. While stopped it sets
 * where the next start begins.
 */
export function seekTo(scheduler: Scheduler, drawer: Drawer, bar: number) {
  if (!scheduler.started) {
    scheduler.lastEnd = bar;
    return;
  }
  const by = bar - Math.max(0, Math.floor(scheduler.now()));
  if (!by) return;
  scheduler.checkpoint = { ...scheduler.checkpoint, cycles: Number(scheduler.checkpoint.cycles) + by };
  scheduler.lastBegin += by;
  scheduler.lastEnd += by;

  // The visuals keep the events around the old place; give them the ones around the new one.
  const now = scheduler.now();
  drawer.lastFrame = null;
  drawer.visibleHaps = (scheduler.pattern?.queryArc(Math.max(0, now + drawer.drawTime[0]), now) ?? []).filter((h) => h.hasOnset());
  drawer.invalidate(scheduler);
}
