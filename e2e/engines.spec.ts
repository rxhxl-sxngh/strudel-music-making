import { readFile } from 'node:fs/promises';
import { expect, OWN_SONG, test } from './app';

/* What browsers do differently: audio output, files, links, dragging, scrolling. */

const LONG_SONG = `$: s("bd*4").hpf(800)
${'// more\n'.repeat(80)}`;

test('a recording is a WAV file with the song in it', async ({ app, page }) => {
  await app.open();
  const record = await app.topBarControl('#record');
  await record.click();
  await app.isPlaying();
  await page.waitForTimeout(1500);
  await (await app.topBarControl('#record')).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.rec-download').click()]);
  expect(download.suggestedFilename()).toMatch(/\.wav$/);
  const wav = await readFile(await download.path());
  expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
  let peak = 0;
  for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  expect(peak).toBeGreaterThan(1000);
  // The page's own player can read it too.
  await expect.poll(() => page.locator('.rec-audio').evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(1);
});

test('a share link made here opens the same song', async ({ app, page, context }) => {
  await app.open();
  await (await app.topBarControl('#share')).click();
  const field = page.locator('.share-url');
  await expect(field).toHaveValue(/#song=/);
  const other = await context.newPage();
  await other.goto(await field.inputValue(), { waitUntil: 'domcontentloaded' });
  await expect.poll(() => other.evaluate(() => (window as any).strudelEditor?.code)).toBe(OWN_SONG);
});

test('dragging a number changes it, and is one undo', async ({ app, page }) => {
  await app.open({ song: LONG_SONG });
  await app.play();
  // Found and measured in one go: the editor swaps this element out every time the playing code lights up.
  const [x, y] = await page.evaluate(() => {
    const number = [...document.querySelectorAll('.scrub-num')].find((e) => e.textContent === '800')!;
    const box = number.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 6, y);
  await page.mouse.up();
  await expect.poll(() => app.code()).toMatch(/hpf\((?!800\))\d+\)/);
  await app.editor.focus();
  await app.shortcut('z');
  expect(await app.code()).toBe(LONG_SONG);
});

test('long code scrolls in its own pane', async ({ app, page, isMobile }) => {
  test.skip(isMobile, 'Playwright has no wheel or swipe on phones');
  await app.open({ song: LONG_SONG });
  await app.editor.hover({ position: { x: 100, y: 100 } });
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.locator('#editor').evaluate((e) => e.scrollTop)).toBeGreaterThan(100);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('drums are fetched before Play, so the first beat is not missing', async ({ app, page }) => {
  const fetched: string[] = [];
  page.on('request', (r) => fetched.push(new URL(r.url()).pathname));
  await app.open({ song: '$: s("bd hh:1")\n$: s("sd").bank("RolandTR909")' });
  for (const file of ['bd/0.wav', 'hh/1.wav', 'RolandTR909_sd/0.wav']) await expect.poll(() => fetched.some((f) => f.endsWith(file)), file).toBe(true);
  await app.isPlaying(false);
});

test('a computer without a sound device still runs the song', async ({ app, page }) => {
  await page.addInitScript(() => {
    const { set } = Object.getOwnPropertyDescriptor(AudioNode.prototype, 'channelCount')!;
    Object.defineProperty(AudioDestinationNode.prototype, 'maxChannelCount', { get: () => 0 });
    Object.defineProperty(AudioDestinationNode.prototype, 'channelCount', {
      get: () => 2,
      set(n) {
        if (!n) throw new DOMException('Channel count cannot be 0', 'NotSupportedError');
        set!.call(this, n);
      },
    });
  });
  await app.open();
  await app.play();
  await expect(page.locator('#status')).not.toHaveClass(/error/);
  await app.makesSound();
});
