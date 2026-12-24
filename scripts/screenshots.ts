/*
 * Takes the pictures in the README again. Run `npm run build` first, then
 * `npm run screenshots`. It plays with the real samples, so it needs the internet.
 */
import { chromium, devices, type BrowserContextOptions, type Page } from '@playwright/test';
import { join } from 'node:path';
import { preview } from 'vite';
import { starterCode, starters } from '../src/starters/starters.ts';

const OUT = join(import.meta.dirname, '../docs/images');
const song = starterCode(starters.find((s) => s.id === 'house')!);

const server = await preview({ preview: { port: 0 }, logLevel: 'warn' });
const url = server.resolvedUrls!.local[0];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

type Clip = { x: number; y: number; width: number; height: number };

async function shoot(name: string, options: BrowserContextOptions, saved: Record<string, string>, prepare: (page: Page) => Promise<void>, clip?: Clip) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  await context.addInitScript((items) => {
    for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
  }, saved);
  const page = await context.newPage();
  await page.goto(url);
  // "Ready" soon turns into "Stopped".
  await page.locator('#status', { hasText: /Ready|Stopped/ }).waitFor({ timeout: 60_000 });
  await prepare(page);
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80, clip });
  console.log(`docs/images/${name}.jpg`);
  await context.close();
}

/** Plays until the visuals have some history to show. */
async function play(page: Page) {
  await page.locator('#play').click();
  await page.waitForFunction(() => (window as any).strudelEditor.repl.scheduler.now() > 4.3, undefined, { timeout: 60_000 });
}

const laptop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
const known = { 'smm:code': song, 'smm:tools': '' };

try {
  await Promise.all([
    shoot('app', laptop, { ...known, 'smm:tool': 'quests' }, play),
    shoot('timeline', laptop, { ...known, 'smm:songmap': 'open' }, async (page) => {
      await page.locator('.sm-form').selectOption('club');
      await play(page);
    }),
    shoot('stage', laptop, known, async (page) => {
      await play(page);
      await page.locator('#stage-mode').click();
      await page.waitForTimeout(2500);
    }),
    shoot('mistake', laptop, { ...known, 'smm:code': 'drums: s("bd*4, [~ cp]*2")\nbass: note("c2 eb2 g2 bb1").s("sawtooth").volume(.5)\n' }, async (page) => {
      await page.locator('#play').click();
      await page.locator('.mk-note').waitFor();
      // The editor flashes when code runs.
      await page.waitForTimeout(1000);
    }, { x: 0, y: 54, width: 640, height: 160 }),
    shoot('phone', devices['iPhone 15'], { ...known, 'smm:tool': 'shape' }, play),
  ]);
} finally {
  await browser.close();
  await server.close();
}
