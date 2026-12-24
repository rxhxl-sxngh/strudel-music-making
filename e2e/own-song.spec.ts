import { expect, OWN_SONG, test } from './app';

const EDITED = OWN_SONG.replace('b3', 'd4');

test('typing is saved', async ({ app, page }) => {
  await app.open();
  await app.type(EDITED);
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await app.code()).toBe(EDITED);
});

test('leaving quests brings the song back, also after a reload', async ({ app, page }) => {
  await app.open();
  await app.type(EDITED);
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  await expect.poll(() => app.code()).not.toBe(EDITED);
  await page.reload();
  await expect(app.editor).toBeVisible();
  await app.openTab('quests');
  await page.locator('[data-test="quests-leave"]').click();
  await expect.poll(() => app.code()).toBe(EDITED);
});

for (const [what, replace] of [
  ['a starter', async (page) => {
    await page.locator('#new-song').click();
    await page.locator('.starter-card').first().click();
  }],
  ['an example', async (page) => {
    await page.locator('#new-song').click();
    await page.locator('.starter-small button').nth(1).click();
  }],
] as [string, (page: import('@playwright/test').Page) => Promise<void>][]) {
  test(`the song ${what} replaced is still there`, async ({ app, page }) => {
    await app.open();
    await app.type(EDITED);
    await replace(page);
    await expect.poll(() => app.code()).not.toBe(EDITED);
    await page.locator('#new-song').click();
    await page.locator('.starter-earlier-song').first().click();
    await expect.poll(() => app.code()).toBe(EDITED);
  });
}

test('parts kept in variables can be muted and laid out like any other', async ({ app, page }) => {
  await app.open({ song: null });
  await page.keyboard.press('Escape');
  await app.type('const beat = s("bd*4")\nconst low = note("c2*4").s("sawtooth")\nstack(beat, low)');
  await app.play();
  const names = page.locator('.layer-panel__row:visible .layer-panel__name');
  await expect(names).toHaveText(['beat', 'low']);
  const sounding = () => page.evaluate(() => (window as any).strudelEditor.repl.scheduler.pattern.queryArc(0, 1).length);
  expect(await sounding()).toBe(8);
  await page.locator('.layer-panel__mute').first().click();
  expect(await sounding()).toBe(4);
  await page.locator('.sm-form').selectOption('beat');
  expect((await app.code()).match(/\.mask\("</g)).not.toBeNull();
  await expect(page.locator('.sm-lane')).toHaveCount(2);
});
