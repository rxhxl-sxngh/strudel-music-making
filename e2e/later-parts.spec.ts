import { expect, test } from './app';

/* Parts of the app that are fetched after the first screen. */

test('stage mode opens while playing, and Esc leaves it', async ({ app, page }) => {
  await app.open();
  await app.play();
  await (await app.topBarControl('#stage-mode')).click();
  await expect(page.locator('.stage-mode')).toBeVisible();
  await expect(page.locator('.sm-chip')).not.toHaveCount(0);
  await app.makesSound();
  await page.keyboard.press('Escape');
  await expect(page.locator('.stage-mode')).toBeHidden();
});

test('the sound browser lists drum machines and plays them', async ({ app, page }) => {
  await app.open();
  await app.openTab('sounds');
  await page.locator('.snd-list button').first().click();
  await app.makesSound();
});

test('a concept card opens from the keyboard', async ({ app, page }) => {
  await app.open();
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => /concepts.*\.js/.test(r.name)));
  await app.editor.click();
  await app.shortcut('Home');
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('F1');
  await expect(page.locator('.cc-card')).toBeVisible();
});

test('a layer explains itself, and an edit it offers can be made and taken back', async ({ app, page }) => {
  await app.open({ song: null });
  await page.locator('.starter-card').first().click();
  const before = await app.code();
  await page.locator('.cc-help').first().click();
  const button = page.locator('.cc-card .cc-do').first();
  await button.click();
  await expect.poll(() => app.code()).not.toBe(before);
  await button.click();
  await expect.poll(() => app.code()).toBe(before);
  await page.locator('.cc-card .cc-chip').first().click();
  await page.locator('.cc-card .cc-back').click();
  await expect(button).toBeVisible();
});

test('a quest links to the cards that explain it', async ({ app, page }) => {
  await app.open();
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  // Opening a quest plays it, and its first test results draw the panel anew.
  await expect(page.locator('.quest-lane-name .fail').first()).toBeVisible();
  await page.locator('.quest-idea [data-card]').first().click();
  await expect(page.locator('.cc-card')).toBeVisible();
});

test('a part that cannot be fetched says so, and the song goes on', async ({ app, page }) => {
  await page.route(/assets\/stagemode.*\.js/, (route) => route.abort());
  await app.open();
  await app.play();
  await (await app.topBarControl('#stage-mode')).click();
  await expect(page.locator('#status')).toHaveClass(/error/);
  await app.makesSound();
});
