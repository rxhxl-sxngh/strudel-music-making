/*
 * Plays a pattern's events outside the song: concept card snippets, chord
 * loops being tried out. The song's own scheduler isn't touched.
 */

export interface EventPlayer {
  /** Sounds one event now-ish. `at` is on the clock that `audioTime` reads. */
  playHap(hap: any, at: number, cps: number): void;
  audioTime(): number;
}

export interface PlayOptions {
  /** Length of one pass, in loops of the pattern. */
  cycles: number;
  cps: number;
  /** How many times to play it through. Infinity keeps going until stopped. */
  passes: number;
  /** Audio time of the first event. Defaults to a moment from now. */
  startAt?: number;
  /** Called often with the loops played so far (negative before the start). Return false to stop. */
  onTick?(loops: number): boolean;
  onStop?(): void;
}

export interface Preview {
  stop(): void;
}

interface EventLike {
  whole?: { begin: { valueOf(): number } } | null;
  hasOnset(): boolean;
}

/** Schedules events just ahead of time, so stopping is heard within a moment. */
export function playEvents(player: EventPlayer, haps: readonly EventLike[], options: PlayOptions): Preview {
  const { cycles, cps, passes, onTick, onStop } = options;
  const queue = haps.filter((h) => h.whole && h.hasOnset()).sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());
  const start = options.startAt ?? player.audioTime() + 0.12;
  let pass = 0;
  let next = 0;
  let stopped = false;
  let timer: number | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    onStop?.();
  };
  const tick = () => {
    const now = player.audioTime();
    while (queue.length && pass < passes) {
      if (next >= queue.length) {
        next = 0;
        pass++;
        continue;
      }
      const at = start + (pass * cycles + queue[next].whole!.begin.valueOf()) / cps;
      if (at > now + 0.15) break;
      const hap = queue[next++];
      // A tab in the background sleeps; skip what it missed instead of playing it all at once.
      if (at > now - 0.25) player.playHap(hap, Math.max(at, now + 0.01), cps);
    }
    const loops = (now - start) * cps;
    if (onTick?.(loops) === false || loops >= passes * cycles) stop();
  };
  timer = window.setInterval(tick, 30);
  return { stop };
}
