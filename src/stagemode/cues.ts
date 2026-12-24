/*
 * Notices when a layer enters or drops out, from nothing but the events around
 * now. That covers every way it can happen: a section mask, a mute, an edit, or
 * a pattern that rests by itself. Pure, so it can be tested without a browser.
 */

/** A layer resting for less than this many cycles is part of its rhythm, not a change in the song. */
export const REST = 2;
/** A re-run empties the events for a moment, which isn't a layer leaving. */
const SETTLE = 0.25;

export interface CueLayer {
  key: string;
  /** Can be heard, as far as mute and solo go. */
  audible: boolean;
  notes: { begin: number; end: number }[];
}

export interface LayerCue {
  here: boolean;
  /** Clock time it last entered or left; null while it is as it was found. */
  since: number | null;
  /** 0 to 1 over the last cycles before it enters. */
  coming: number;
}

interface State extends LayerCue {
  /** Clock time since which nothing of it could be found. */
  goneAt: number | null;
}

export class Cues {
  private layers = new Map<string, State>();
  private found = false;

  /** Forget everything: the next layers seen are the starting point. */
  reset() {
    this.layers.clear();
    this.found = false;
  }

  get(key: string): LayerCue | undefined {
    return this.layers.get(key);
  }

  /** `time` is in cycles, `clock` in seconds. */
  update(layers: CueLayer[], time: number, clock: number) {
    // Someone who opens the stage in the middle of a song sees it as it is, without everything arriving.
    const quiet = !this.found && time > 0.5;
    if (layers.length) this.found = true;
    const seen = new Set<string>();
    for (const { key, audible, notes } of layers) {
      seen.add(key);
      const next = Math.min(...notes.map((n) => (n.begin > time ? n.begin - time : Infinity)));
      // Even the shortest note is noticed, whatever the frame rate.
      const sounds = notes.some((n) => n.begin <= time && Math.max(n.end, n.begin + 0.1) > time);
      let state = this.layers.get(key);
      if (!state) this.layers.set(key, (state = { here: false, since: null, coming: 0, goneAt: null }));
      if (!state.here) {
        const rests = quiet && notes.some((n) => n.end <= time) && next < REST;
        if (audible && (sounds || rests)) Object.assign(state, { here: true, since: quiet ? null : clock, goneAt: null });
      } else if (!audible) this.leave(state, clock);
      else if (sounds || next < REST) state.goneAt = null;
      else this.fade(state, clock);
      state.coming = !state.here && audible && next < REST ? 1 - next / REST : 0;
    }
    for (const [key, state] of this.layers) {
      if (seen.has(key)) continue;
      state.coming = 0;
      if (state.here) this.fade(state, clock);
    }
  }

  private fade(state: State, clock: number) {
    state.goneAt ??= clock;
    if (clock - state.goneAt >= SETTLE) this.leave(state, clock);
  }

  private leave(state: State, clock: number) {
    Object.assign(state, { here: false, since: clock, goneAt: null });
  }
}
