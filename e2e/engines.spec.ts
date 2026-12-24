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
  // By the recording's own clock, since a busy machine plays slower than real time.
  await expect(record).toHaveText(/0:0[2-9]/, { timeout: 15_000 });
  // Held down as long as a person does: Safari drops the click if the button's text is replaced meanwhile.
  await (await app.topBarControl('#record')).click({ delay: 250 });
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

test('a performance on the stage becomes a video, or a sound file where the browser makes no videos', async ({ app, page }) => {
  await app.open();
  await (await app.topBarControl('#stage-mode')).click();
  await app.isPlaying();
  // Going fullscreen changes the size of the window, and a click in the middle of that misses. Not every browser does it.
  await page.waitForFunction(() => document.fullscreenElement, null, { timeout: 2000 }).catch(() => {});
  // Firefox falls back out of fullscreen when it is clicked while still getting there, so let the size settle.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let timer = setTimeout(resolve, 1000);
        addEventListener('resize', () => {
          clearTimeout(timer);
          timer = setTimeout(resolve, 1000);
        });
      }),
  );
  const record = page.locator('[data-test="stage-record"]');
  await record.click();
  await expect(record).toHaveClass(/recording/);
  // By the recording's own clock, since a busy machine plays slower than real time.
  await expect(record).toHaveText(/0:0[3-9]/, { timeout: 15_000 });
  // Leaving the stage ends the video and keeps it.
  await page.keyboard.press('Escape');
  await expect(page.locator('.stage-mode')).toBeHidden();
  const films = await page.evaluate(() => typeof MediaRecorder === 'function');
  if (!films) {
    // The sound goes on: it doesn't need the stage.
    await (await app.topBarControl('#record')).click();
    await expect(page.locator('.rec-audio')).toBeVisible();
    return;
  }
  const video = page.locator('.rec-video');
  await expect(video).toBeInViewport();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.rec-download').click()]);
  expect(download.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  // It knows its length, so players can skip in it, and has a picture in a shape that apps expect.
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(1.5);
  expect(await video.evaluate((v: HTMLVideoElement) => v.duration)).toBeLessThan(30);
  const [w, h] = await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight]);
  expect(Math.max(w, h) / Math.min(w, h)).toBeCloseTo(16 / 9, 2);
  // Skip to the middle and look: something is drawn, on both the code's side and the stage's.
  const lit = await video.evaluate(async (v: HTMLVideoElement) => {
    v.currentTime = v.duration / 2;
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas');
    [c.width, c.height] = [160, 90];
    const ctx = c.getContext('2d')!;
    ctx.drawImage(v, 0, 0, 160, 90);
    const brightest = (x: number, w: number) => Math.max(...ctx.getImageData(x, 0, w, 90).data.filter((_, i) => i % 4 !== 3));
    return [brightest(0, 50), brightest(60, 100)];
  });
  for (const side of lit) expect(side).toBeGreaterThan(80);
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
  // The help mark after a layer's name arrives later than the editor, and moves what is behind it.
  await expect(page.locator('.cc-help')).toBeVisible();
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
