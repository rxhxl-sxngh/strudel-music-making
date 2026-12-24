import * as core from '@strudel/core';
import { Scale } from '@tonaljs/tonal';
import type { Known } from './types.ts';

/** What the sound registry looks like from here. */
export interface SoundSource {
  sounds(): Record<string, { data?: { type?: string } } | undefined>;
  banks(): string[];
  loaded(): boolean;
}

/** Names Strudel adds while running code, so no module lists them. */
const FROM_REPL = ['all', 'each', 'hush', 'cpm', 'setCps', 'setcps', 'setCpm', 'setcpm'];

/** Reads what exists from Strudel itself: its modules, its patterns and its sound registry. */
export function knownFrom(modules: object[], source: SoundSource): Known {
  const { Pattern } = core;
  const globals = new Set([...FROM_REPL, ...modules.flatMap((mod) => Object.keys(mod))]);
  const chords = new Map<string, boolean>();
  const isMethod = (name: string) => name !== 'constructor' && name in Pattern.prototype && !(name in Object.prototype);
  const scaleNames = () => Scale.names() as string[];

  return {
    isMethod,
    methods: () => Object.getOwnPropertyNames(Pattern.prototype).filter((n) => /^[a-z]/i.test(n) && isMethod(n)),
    // Functions made with register() in the song itself end up on patterns and on the page.
    isGlobal: (name) => globals.has(name) || (isMethod(name) && typeof (globalThis as any)[name] === 'function'),
    globals: () => [...globals].filter((n) => /^[a-z]/i.test(n)),
    hasSound: (name) => !!source.sounds()[name.toLowerCase()],
    sounds: () => Object.keys(source.sounds()),
    banks: source.banks,
    isSynth: (name) => source.sounds()[name.toLowerCase()]?.data?.type === 'synth',
    get soundsLoaded() {
      return source.loaded();
    },
    isScale: (name) => !Scale.get(name).empty,
    scales: scaleNames,
    isChord(name) {
      if (!chords.has(name)) {
        // The same lookup the song itself will do; it gives no notes for a name it doesn't have.
        let notes = 0;
        try {
          if (/^[A-G]/.test(name)) notes = quietly(() => core.reify({ chord: name }).voicing().queryArc(0, 1).length);
        } catch {
          // not a chord
        }
        chords.set(name, notes > 0);
      }
      return chords.get(name)!;
    },
  };
}

/** Strudel announces every unknown chord in the console, which would only confuse here. */
function quietly<T>(run: () => T): T {
  const log = console.log;
  console.log = () => {};
  try {
    return run();
  } finally {
    console.log = log;
  }
}
