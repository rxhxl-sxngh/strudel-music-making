import type { Page } from '@playwright/test';
import { expect, test } from './app';

const notes = (page: Page) => page.locator('[data-test="mistake"]');
const fixes = (page: Page) => page.locator('[data-test="mistake-fix"]');

test('a misspelt sound is pointed out where it is, and one press repairs it', async ({ app, page }) => {
  const song = '$: s("bdd*4")\n$: s("hh*8")\n';
  await app.open({ song });
  await expect(notes(page)).toHaveCount(0);
  await app.play();
  await expect(notes(page)).toHaveCount(1);
  await expect(page.locator('.mk-spot')).toHaveText('bdd');
  // Nothing is changed unasked.
  expect(await app.code()).toBe(song);
  await fixes(page).first().click();
  expect(await app.code()).toBe(song.replace('bdd', 'bd'));
  await expect(notes(page)).toHaveCount(0);
  await app.isPlaying();
  expect(await page.evaluate(() => localStorage.getItem('smm:code'))).toBe(song.replace('bdd', 'bd'));
});

test('two lines without names: both play after the fix', async ({ app, page }) => {
  await app.open({ song: 's("bd*4")\nnote("c3 e3").s("sawtooth")' });
  await app.play();
  await fixes(page).first().click();
  expect(await app.code()).toBe('$: s("bd*4")\n$: note("c3 e3").s("sawtooth")');
  await expect(page.locator('#layers .layer-panel__row:visible')).toHaveCount(2);
  await expect(notes(page)).toHaveCount(0);
});

test('a missing bracket is explained, and the song starts once it is repaired', async ({ app, page }) => {
  await app.open({ song: '$: s("bd [sd hh")' });
  await page.locator('#play').click();
  await expect(notes(page)).toHaveCount(1);
  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(page.locator('#status')).not.toContainText('Expected');
  await fixes(page).first().click();
  await app.isPlaying();
  await app.makesSound();
  await expect(notes(page)).toHaveCount(0);
  await expect(page.locator('#status')).not.toHaveClass(/error/);
});

test('typing brings up no notes, and repairing by hand takes them away', async ({ app, page }) => {
  await app.open({ song: '$: s("bd [sd hh")' });
  await page.locator('#play').click();
  await expect(notes(page)).toHaveCount(1);
  await page.locator('.cm-line').first().click();
  await page.keyboard.press('End');
  for (const key of ['ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key);
  await page.keyboard.type(']');
  await expect(notes(page)).toHaveCount(0);
  await app.play();
  // New mistakes wait for the next run.
  await app.type('$: s("bdd [sd hh")');
  await page.waitForTimeout(600);
  await expect(notes(page)).toHaveCount(0);
});

test('a note that was closed stays away on the next run', async ({ app, page }) => {
  await app.open({ song: 'setcpm(120)\n$: s("bd")' });
  await app.play();
  await page.locator('[data-test="mistake-close"]').click();
  await expect(notes(page)).toHaveCount(0);
  await page.locator('#play').click();
  await page.waitForTimeout(600);
  await expect(notes(page)).toHaveCount(0);
});

test('another song starts without the notes of the last one', async ({ app, page }) => {
  await app.open({ song: '$: s("bdd")' });
  await app.play();
  await expect(notes(page)).toHaveCount(1);
  await page.locator('#new-song').click();
  await page.locator('.starter-small button').nth(1).click();
  await expect(notes(page)).toHaveCount(0);
});

test('an empty editor says so', async ({ app, page }) => {
  await app.open({ song: OWN });
  await app.editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  const before = await page.locator('#status').textContent();
  await page.locator('#play').click();
  await expect(page.locator('#status')).not.toHaveText(before!);
});

test.describe('with the sample sites down', () => {
  test.use({ sites: 'down' });
  test('a recorded sound is not called a typo', async ({ app, page }) => {
    await app.open({ song: '$: s("bd*4")' });
    await app.play();
    await expect(notes(page)).toHaveCount(1);
    await expect(fixes(page)).toHaveCount(0);
  });
});

const OWN = '$: s("sawtooth")';
