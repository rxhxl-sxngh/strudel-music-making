import { samples } from '@strudel/webaudio';

// index.html starts these downloads early; keep the addresses there in step.
const PACKS = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';

/** The drum machines' sounds, by names like "RolandTR909_bd". Empty until loadSoundPacks is done. */
export let machineMap: Record<string, unknown> = {};

/** Registers the drum machines (for .bank("RolandTR909") and friends) and a piano. */
export async function loadSoundPacks(): Promise<void> {
  const fetchMap = async (file: string) => {
    const res = await fetch(`${PACKS}/${file}`);
    if (!res.ok) throw new Error(`${file}: ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  };
  await Promise.all([
    fetchMap('tidal-drum-machines.json').then(async (map) => {
      await samples(map);
      const { _base, ...rest } = map;
      machineMap = rest;
    }),
    fetchMap('piano.json').then((map) => samples(map)),
  ]);
}
