/** A stretch of the code, as character offsets. */
export interface Spot {
  from: number;
  to: number;
}

export interface Change extends Spot {
  insert: string;
}

/** An edit that would solve it. Only ever made when the person presses its button. */
export interface Fix {
  label: string;
  /** Sorted, not overlapping. */
  changes: Change[];
}

export interface Mistake {
  /** What sort of mistake, e.g. 'sound' or 'mini'. */
  kind: string;
  /** True when the code can't run at all; false when it runs but not the way it looks. */
  stops: boolean;
  /** Where in the code, in order. Empty when it can't be pinned down. */
  spots: Spot[];
  /** Plain words. `backticks` mark code. */
  text: string;
  fixes: Fix[];
}

/** What exists in Strudel right now, so typos can be told from real names. */
export interface Known {
  /** Something you can chain on a pattern: .lpf(), .fast(). */
  isMethod(name: string): boolean;
  methods(): string[];
  /** Something you can write on its own: s, note, stack, sine. */
  isGlobal(name: string): boolean;
  globals(): string[];
  hasSound(name: string): boolean;
  sounds(): string[];
  /** The drum machines, spelled the way people write them: RolandTR909. */
  banks(): string[];
  /** Made by the browser rather than played from a recording. */
  isSynth(name: string): boolean;
  /** False while the lists of recorded sounds are still on their way, or couldn't be fetched. */
  soundsLoaded: boolean;
  isScale(name: string): boolean;
  scales(): string[];
  isChord(name: string): boolean;
}

export function applyChanges(code: string, changes: Change[]): string {
  let out = code;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}
