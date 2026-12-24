import { encodeSong } from '../src/share/link';
import { expect, OWN_SONG, test, type App } from './app';

/** A song that leaves a trace if its code runs. */
const SHARED = `globalThis.sharedCodeRan = (globalThis.sharedCodeRan ?? 0) + 1
$: note("c4 e4").s("sawtooth").gain(.8)
`;
const link = async () => `#${await encodeSong({ code: SHARED, name: 'A gift', view: '' })}`;
const runs = (app: App) => app.page.evaluate(() => (window as any).sharedCodeRan ?? 0);

test('a shared song waits for Play', async ({ app, page }) => {
  await app.open({ path: await link() });
  expect(await app.code()).toBe(SHARED);

  // Look around the way a careful visitor would. None of it may run the code.
  await app.editor.click();
  await page.keyboard.press('ArrowDown');
  for (const tab of ['quests', 'chords', 'jam', 'takes', 'sounds', 'arrange']) await app.openTab(tab);
  await (await app.topBarControl('#stage-mode')).click();
  await expect(page.locator('.stage-mode')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.stage-mode')).toBeHidden();
  await (await app.topBarControl('#record')).click();
  await app.isSilent();
  await app.isPlaying(false);
  expect(await runs(app)).toBe(0);

  await app.play();
  await app.makesSound();
  expect(await runs(app)).toBeGreaterThan(0);
});

test('the Play button that comes with a shared song works', async ({ app, page }) => {
  await app.open({ path: await link() });
  await page.locator('[data-test="shared-play"]').click();
  await app.isPlaying();
  await app.makesSound();
});

test('a link opened while a song plays stops it and does not run', async ({ app, page }) => {
  await app.open();
  await app.play();
  await app.makesSound();
  const hash = await link();
  await page.evaluate((h) => (location.hash = h), hash);
  await expect.poll(() => app.code()).toBe(SHARED);
  await app.isPlaying(false);
  await app.isSilent();
  expect(await runs(app)).toBe(0);
});

test('the visitor gets their own song back', async ({ app, page }) => {
  await app.open({ path: await link() });
  expect(await app.code()).toBe(SHARED);
  await page.reload();
  await page.locator('[data-test="own-song"]').click();
  await expect.poll(() => app.code()).toBe(OWN_SONG);
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await app.code()).toBe(OWN_SONG);
  expect(await runs(app)).toBe(0);
});

test('a damaged link leaves the song alone', async ({ app }) => {
  await app.open({ path: '#song=zAAAA' });
  expect(await app.code()).toBe(OWN_SONG);
});
