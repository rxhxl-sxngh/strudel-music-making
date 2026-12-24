import type { BrowserContext } from '@playwright/test';

/*
 * Stand-ins for the sites Strudel fetches sounds from, so tests give the same
 * answer whether or not those sites are up. Every sample is the same short,
 * loud tone: enough to tell sound from silence.
 */

// Only names the real Dirt-Samples list has, or a test would pass on a sound that is silent for people. It has no oh or rim.
const DIRT = ['bd', 'sd', 'sn', 'hh', 'cp', 'rm', 'rs', 'cr', '808oh', '808bd'];
const MACHINES = ['RolandTR909_bd', 'RolandTR909_sd', 'RolandTR909_hh', 'RolandTR808_bd', 'RolandTR808_hh'];

const map = (names: string[], base: string) => ({
  _base: `https://raw.githubusercontent.com/${base}/`,
  ...Object.fromEntries(names.map((name) => [name, [`${name}/0.wav`, `${name}/1.wav`]])),
});

/** A 440 Hz tone, 0.2 s, 16-bit mono. */
export function tone(): Buffer {
  const rate = 22050;
  const frames = rate / 5;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + frames * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(20000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return wav;
}

export type SiteMode = 'up' | 'down' | 'hanging';

/** Answer every request that leaves the test server, `delay` ms later. Nothing reaches the internet. */
export async function fakeSampleSites(context: BrowserContext, mode: SiteMode = 'up', delay = 0) {
  const wav = tone();
  await context.route(
    (url) => url.protocol.startsWith('http') && url.hostname !== 'localhost',
    async (route) => {
      if (mode === 'hanging') return; // never answered
      if (mode === 'down') return route.abort('connectionrefused');
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const { pathname } = new URL(route.request().url());
      const headers = { 'access-control-allow-origin': '*' };
      if (pathname.endsWith('.wav')) return route.fulfill({ body: wav, contentType: 'audio/wav', headers });
      if (pathname.endsWith('/strudel.json')) return route.fulfill({ json: map(DIRT, 'test/dirt'), headers });
      if (pathname.endsWith('/tidal-drum-machines.json')) return route.fulfill({ json: map(MACHINES, 'test/machines'), headers });
      if (pathname.endsWith('/piano.json')) return route.fulfill({ json: { _base: 'https://raw.githubusercontent.com/test/', piano: { C4: 'piano/c4.wav' } }, headers });
      return route.fulfill({ status: 404, headers });
    },
  );
}
