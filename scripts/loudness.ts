/*
 * How loud is every song, and every layer in it? Run `npm run build` first,
 * then `npm run loudness`, or `npm run loudness -- house lofi` for some songs.
 * Plays in real time with the real samples, so it needs the internet.
 *
 *   peak    highest true peak sent to the speakers; above 0 dBTP would clip
 *   song    loudness of the whole song, LUFS (ITU-R BS.1770)
 *   layers  loudness of each layer before the limiter, compared with the drums
 *   phone   the same through a small speaker, which plays next to nothing below 250 Hz
 */
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { SOUNDS } from '../src/chords/insert.ts';
import { examples } from '../src/examples.ts';
import { parseLayers } from '../src/layers/parseLayers.ts';
import { quests, solvedLayers } from '../src/quests/quests.ts';
import { starterCode, starters } from '../src/starters/starters.ts';

const DIST = join(import.meta.dirname, '../dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const AT_ONCE = 3;
const PHONE_LOW_CUT = 250;

/** Before the last quest, whose layers come in one by one. */
const questSong = Object.entries(solvedLayers(quests.length - 2)).map(([name, code]) => `${name}: ${code}`).join('\n\n');
const songs = [
  ...starters.map((s) => ({ name: s.name, code: starterCode(s) })),
  ...examples,
  { name: 'Quest song', code: `setcpm(120/4)\n${questSong}` },
  { name: 'Chords panel sounds', code: `setcpm(120/4)\ndrums: s("bd*4, ~ cp ~ cp, [~ hh]*4").gain(.7)\n${SOUNDS.map((s) => `${s.id}: chord("<Cm Ab Eb Bb>").voicing()${s.code}`).join('\n')}` },
].filter(({ name }) => {
  const wanted = process.argv.slice(2).map((a) => a.toLowerCase());
  return !wanted.length || wanted.some((w) => name.toLowerCase().includes(w));
});

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

function filter(x: Float32Array, [b0, b1, b2, a1, a2]: Biquad): Float32Array {
  const y = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const out = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x[i], y1, out];
    y[i] = out;
  }
  return y;
}

/** High-pass, or with `gain` (dB) a high shelf, in the form BS.1770 uses. */
function highBand(rate: number, hz: number, q: number, gain?: number): Biquad {
  const k = Math.tan((Math.PI * hz) / rate);
  const a0 = 1 + k / q + k * k;
  const back: [number, number] = [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  if (gain === undefined) return [1 / a0, -2 / a0, 1 / a0, ...back];
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, ...back];
}

/** Integrated loudness in LUFS, with the standard's two gates. */
function loudness(channels: Float32Array[], rate: number): number {
  const weighted = channels.map((c) => filter(filter(c, highBand(rate, 1681.974450955533, 0.7071752369554196, 3.999843853973347)), highBand(rate, 38.13547087602444, 0.5003270373238773)));
  const block = Math.round(rate * 0.4);
  const powers: number[] = [];
  for (let at = 0; at + block <= channels[0].length; at += block / 4) {
    let sum = 0;
    for (const c of weighted) for (let i = Math.floor(at); i < Math.floor(at) + block; i++) sum += c[i] * c[i];
    powers.push(sum / block);
  }
  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const mean = (ps: number[]) => ps.reduce((a, b) => a + b, 0) / ps.length;
  const loud = powers.filter((p) => lufs(p) > -70);
  if (!loud.length) return -Infinity;
  const gate = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter((p) => lufs(p) > gate)));
}

/** Highest point of the curve between the samples too (4x oversampled), in dB. */
function truePeak(channels: Float32Array[]): number {
  const HALF = 12;
  let peak = 0;
  for (const c of channels) {
    for (let i = HALF; i < c.length - HALF; i++) {
      peak = Math.max(peak, Math.abs(c[i]));
      if (Math.abs(c[i]) < peak * 0.7) continue;
      for (const f of [0.25, 0.5, 0.75]) {
        let v = 0;
        for (let k = -HALF + 1; k <= HALF; k++) {
          const d = f - k;
          v += c[i + k] * (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (HALF + 1)));
        }
        peak = Math.max(peak, Math.abs(v));
      }
    }
  }
  return 20 * Math.log10(peak);
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url!, 'http://x');
  const file = pathname === '/' ? '/index.html' : pathname;
  try {
    const body = await readFile(join(DIST, file));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const url = `http://localhost:${(server.address() as { port: number }).port}/`;
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

/** Copies what is connected to the speakers (0) and what each orbit puts out (its number). */
function installTaps() {
  const w = window as any;
  const taps = (w.taps = {} as Record<number, Float32Array[]>);
  const code = `registerProcessor('tap', class extends AudioWorkletProcessor {
    process([input]) {
      const n = 128, out = new Float32Array(2 * n);
      if (input[0]) { out.set(input[0]); out.set(input[1] ?? input[0], n); }
      this.port.postMessage(out);
      return true;
    }
  });`;
  const ready = new WeakMap<BaseAudioContext, Promise<void>>();
  const connect = AudioNode.prototype.connect as (...args: any[]) => any;
  w.tap = async (node: AudioNode, id: number) => {
    const ctx = node.context;
    if (!ready.has(ctx)) ready.set(ctx, ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))));
    await ready.get(ctx);
    const worklet = new AudioWorkletNode(ctx, 'tap', { channelCount: 2, channelCountMode: 'explicit' });
    worklet.port.onmessage = ({ data }) => (taps[id] ??= []).push(data);
    connect.call(node, worklet);
    connect.call(worklet, ctx.destination);
  };
  AudioNode.prototype.connect = function (this: AudioNode, ...args: any[]) {
    if (args[0] instanceof AudioDestinationNode && this instanceof WaveShaperNode) void w.tap(this, 0);
    return connect.apply(this, args);
  } as any;
}

async function record(code: string, seconds: number, orbits: number[]) {
  const context = await browser.newContext();
  const page: Page = await context.newPage();
  const problems = new Set<string>();
  page.on('console', (m) => /could not|error|took too long|too late|not found|failed/i.test(m.text()) && problems.add(m.text().replace(/%c|background-color.*$/g, '').trim().slice(0, 100)));
  await page.addInitScript(installTaps);
  await page.addInitScript((c) => localStorage.setItem('smm:code', c), code);
  await page.goto(url);
  await page.waitForFunction(() => /Ready/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.mouse.click(2, 2);
  await page.evaluate(async (ids) => {
    const w = window as any;
    for (const id of ids) await w.tap(w.getSuperdoughAudioController().getOrbit(id, [0, 1]).output, id);
  }, orbits);
  await page.evaluate(() => document.getElementById('play')!.click());
  await page.waitForFunction(() => (window as any).strudelEditor.repl.scheduler.started);
  // Drop the silence before the first beat, then record.
  await page.waitForTimeout(300);
  const { rate, encoded } = await page.evaluate(
    async ({ seconds, ids }) => {
      const w = window as any;
      const rate = w.getAudioContext().sampleRate as number;
      for (const id of ids) w.taps[id] = [];
      await new Promise((r) => setTimeout(r, seconds * 1000));
      const encoded: Record<number, string> = {};
      for (const id of ids) {
        const blob = new Blob(w.taps[id]);
        encoded[id] = await new Promise((r) => {
          const reader = new FileReader();
          reader.onload = () => r((reader.result as string).split(',')[1]);
          reader.readAsDataURL(blob);
        });
      }
      return { rate, encoded };
    },
    { seconds, ids: [0, ...orbits] },
  );
  await context.close();
  const sound = Object.fromEntries(
    Object.entries(encoded).map(([id, base64]) => {
      const bytes = Buffer.from(base64, 'base64');
      const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
      const channels = [new Float32Array(all.length / 2), new Float32Array(all.length / 2)];
      for (let i = 0; i < all.length / 256; i++) for (const c of [0, 1]) channels[c].set(all.subarray(i * 256 + c * 128, i * 256 + c * 128 + 128), i * 128);
      return [id, channels];
    }),
  );
  return { rate, sound, problems: [...problems] };
}

const db = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : 'silent').padStart(7);

async function measure({ name, code }: { name: string; code: string }): Promise<string> {
  const { layers } = parseLayers(code);
  // Each layer on a mixer channel of its own, from the last layer up so that offsets stay right.
  let split = code;
  for (const [i, l] of [...layers.entries()].reverse()) {
    const text = code.slice(l.start, l.end).replace(/(\s*\/\/[^\n]*|\s)+$/, '');
    split = `${split.slice(0, l.start + text.length)}.orbit(${i + 20})${split.slice(l.start + text.length)}`;
  }
  const cpm = eval(/setcpm\(([\d/. ]+)\)/.exec(code)?.[1] ?? '30') as number;
  const { rate, sound, problems } = await record(split, (4 * 60) / cpm, layers.map((_, i) => i + 20));
  const low = (cs: Float32Array[]) => cs.map((c) => filter(filter(c, highBand(rate, PHONE_LOW_CUT, 0.54)), highBand(rate, PHONE_LOW_CUT, 1.31)));
  const levels = layers.map((l, i) => {
    const own = sound[i + 20];
    return { name: l.name, text: l.text, full: loudness(own, rate), phone: loudness(low(own), rate) };
  });
  const drums = levels.find((l) => /\bs\("[^"]*(bd|808)/.test(l.text) && !/note|chord/.test(l.text)) ?? levels[0];
  const lines = levels.map((l) => `    ${l.name.slice(0, 24).padEnd(24)} ${db(l.full)} LUFS ${db(l.full - drums.full)} to drums   phone ${db(l.phone - l.full)} lost, ${db(l.phone - drums.phone)} to drums`);
  const notes = problems.map((p) => `    ! ${p}`);
  return [`${name.padEnd(28)} song ${db(loudness(sound[0], rate))} LUFS   peak ${db(truePeak(sound[0]))} dBTP`, ...lines, ...notes].join('\n');
}

const queue = [...songs];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let song = queue.shift(); song; song = queue.shift()) console.log(await measure(song).catch((e) => `${song!.name}: ${e}`));
  }),
);
await browser.close();
server.close();
