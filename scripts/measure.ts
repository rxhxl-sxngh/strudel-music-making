/*
 * How fast is the built app? Run `npm run build` first, then `npm run measure`.
 *
 *   load   a cold visit on a slow phone connection with a CPU four times slower
 *   play   main-thread work per frame while a busy song plays, in every view
 *
 * Sample sites are replaced by stand-ins, so numbers compare between runs.
 */
import { chromium, type CDPSession, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fakeSampleSites } from '../e2e/sampleSites.ts';

const DIST = join(import.meta.dirname, '../dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const RUNS = 3;
const PLAY_SECONDS = 4;

const BUSY = `setcpm(140/4)
drums: s("bd*4, [- cp]*2, hh*16, [- oh]*4, rim(5,16)").gain(.7)
bass: note("<c2 c2 ab1 bb1>*16").s("sawtooth").lpf(600).decay(.12).sustain(0)
chords: chord("<Cm7 Cm7 Ab^7 Bb7>").voicing().struct("x*8").s("triangle").gain(.35)
arp: n("0 .. 15").scale("C4:minor").s("square").lpf(2400).decay(.1).sustain(0).gain(.4)
lead: n("<[0 ~ 2 4]*4 [~ 4 2 ~]*4>").scale("C5:minor:pentatonic").s("sine").gain(.4)
`;

// GitHub Pages compresses what it serves, so this server does too.
const server = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://x').pathname;
  try {
    const body = await readFile(join(DIST, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': TYPES[extname(path === '/' ? '.html' : path)] ?? 'text/html', 'content-encoding': 'gzip' });
    res.end(gzipSync(body));
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const url = `http://localhost:${(server.address() as { port: number }).port}/`;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function open(slow: boolean, view = 'tracks'): Promise<{ page: Page; cdp: CDPSession }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fakeSampleSites(context, 'up', slow ? 600 : 0);
  const page = await context.newPage();
  await page.addInitScript(([code, visual]) => {
    localStorage.setItem('smm:code', code);
    localStorage.setItem('smm:visual', visual);
  }, [BUSY, view]);
  const cdp = await context.newCDPSession(page);
  if (slow) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  return { page, cdp };
}

async function measureLoad() {
  const seen = { editor: [] as number[], ready: [] as number[], bytes: 0 };
  for (let i = 0; i < RUNS; i++) {
    const { page, cdp } = await open(true);
    let bytes = 0;
    cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
    await page.goto(url, { waitUntil: 'commit' });
    await page.waitForSelector('#editor .cm-content');
    seen.editor.push(await page.evaluate(() => performance.now()));
    await page.waitForFunction(() => /Ready/.test(document.getElementById('status')?.textContent ?? ''));
    seen.ready.push(await page.evaluate(() => performance.now()));
    seen.bytes = bytes;
    await page.context().close();
  }
  console.log(`load   ${(seen.bytes / 1024).toFixed(0)} KB downloaded by then, editor after ${(median(seen.editor) / 1000).toFixed(2)} s, ready to play after ${(median(seen.ready) / 1000).toFixed(2)} s`);
}

async function measurePlay(view: string, stage = false) {
  const { page, cdp } = await open(false, view);
  await page.goto(url);
  await page.waitForFunction(() => /Ready/.test(document.getElementById('status')?.textContent ?? ''));
  await cdp.send('Performance.enable');
  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const get = (name: string) => metrics.find((m) => m.name === name)!.value * 1000;
    return { script: get('ScriptDuration'), layout: get('LayoutDuration') + get('RecalcStyleDuration'), task: get('TaskDuration') };
  };
  const frames = (ms: number) =>
    page.evaluate(
      (ms) =>
        new Promise<number[]>((done) => {
          const gaps: number[] = [];
          const start = performance.now();
          let last = start;
          const tick = () => {
            const now = performance.now();
            gaps.push(now - last);
            last = now;
            if (now - start < ms) requestAnimationFrame(tick);
            else done(gaps);
          };
          requestAnimationFrame(tick);
        }),
      ms,
    );
  if (view !== 'idle') {
    await page.click('#play');
    if (stage) await page.click('#stage-mode');
    await page.waitForTimeout(2000);
  }
  const before = await read();
  const gaps = await frames(PLAY_SECONDS * 1000);
  const after = await read();
  const n = gaps.length;
  const per = (key: keyof typeof before) => ((after[key] - before[key]) / n).toFixed(2);
  gaps.sort((a, b) => a - b);
  console.log(
    `${(stage ? 'stage' : view).padEnd(10)} ${(1000 / (gaps.reduce((a, b) => a + b) / n)).toFixed(0).padStart(3)} fps, slowest 1% ${gaps[Math.floor(n * 0.99)].toFixed(0)} ms; per frame: script ${per('script')} ms, layout+style ${per('layout')} ms, all ${per('task')} ms`,
  );
  await page.context().close();
}

await measureLoad();
await measurePlay('idle');
for (const view of ['tracks', 'orbit', 'pianoroll', 'off']) await measurePlay(view);
await measurePlay('tracks', true);
await browser.close();
server.close();
