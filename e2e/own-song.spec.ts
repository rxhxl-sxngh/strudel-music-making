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

const VARIABLES = 'const beat = s("bd*4")\nconst low = note("c2*4").s("sawtooth")\nconst high = note("c5*8").s("triangle")\n';
const soundsIn = (page: import('@playwright/test').Page, bar: number) =>
  page.evaluate(
    (bar) => [...new Set((window as any).strudelEditor.repl.scheduler.pattern.queryArc(bar, bar + 1).map((h: any) => h.value.s))].sort().join(' '),
    bar,
  );

test('a song put together with arrange() has layers to mute and a line for each on the timeline', async ({ app, page }) => {
  await app.open({ song: null });
  await page.keyboard.press('Escape');
  await app.type(`${VARIABLES}const verse = stack(beat, low)\narrange([2, verse], [2, stack(verse, high)])`);
  await app.play();
  const rows = page.locator('.layer-panel__row:visible');
  await expect(rows.locator('.layer-panel__name')).toHaveText(['beat', 'low', 'high']);
  expect(await soundsIn(page, 2)).toBe('bd sawtooth triangle');
  await rows.nth(1).locator('.layer-panel__mute').click();
  expect(await soundsIn(page, 0)).toBe('bd');
  expect(await soundsIn(page, 2)).toBe('bd triangle');
  // A colour of its own, the same on the timeline.
  const colors = await rows.evaluateAll((all) => all.map((r) => (r as HTMLElement).style.getPropertyValue('--layer-color')));
  expect(new Set(colors).size).toBe(3);
  if ((await page.locator('.sm-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('.sm-toggle').click();
  await expect(page.locator('.sm-lane')).toHaveCount(3);
  expect(await page.locator('.sm-lane').evaluateAll((all) => all.map((r) => (r as HTMLElement).style.getPropertyValue('--lane')))).toEqual(colors);
  await expect(page.locator('.sm-lane').nth(2).locator('.sm-block').first()).toHaveClass(/off/);
  await expect(page.locator('.songmap .sm-note')).toContainText('arrange(');
});

test('every layer that a loop makes can be muted', async ({ app, page }) => {
  await app.open({ song: null });
  await page.keyboard.press('Escape');
  await app.type('for (const wave of ["sine", "square", "triangle"]) {\n  $: note("c3*2").s(wave)\n}\nbeat: s("bd*4")');
  await app.play();
  const rows = page.locator('.layer-panel__row:visible');
  await expect(rows.locator('.layer-panel__name')).toHaveText(['sine', 'square', 'triangle', 'beat']);
  await rows.nth(1).locator('.layer-panel__mute').click();
  expect(await soundsIn(page, 0)).toBe('bd sine triangle');
  // The mute stays with its layer when the list grows.
  await app.type('for (const wave of ["sawtooth", "sine", "square", "triangle"]) {\n  $: note("c3*2").s(wave)\n}\nbeat: s("bd*4")');
  await page.locator('#play').click();
  await expect(rows.locator('.layer-panel__name')).toHaveText(['sawtooth', 'sine', 'square', 'triangle', 'beat']);
  expect(await soundsIn(page, 0)).toBe('bd sawtooth sine triangle');
});

test('a song of one part says why there is nothing to mute', async ({ app, page }) => {
  await app.open({ song: null });
  await page.keyboard.press('Escape');
  await app.type('note("c3 e3").s("sawtooth")');
  await app.play();
  await expect(page.locator('.layer-panel__empty')).toContainText('one part');
});
