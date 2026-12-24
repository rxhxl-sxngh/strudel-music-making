import { expect, test, type App } from './app';

/* Which tools have a tab: three for a newcomer, the others when they are needed or asked for. */

const FIRST = ['quests', 'sounds', 'shape'];
const names = (tabs: (HTMLElement | SVGElement)[]) => tabs.map((t) => t.dataset.tab);
const extra = (app: App) => app.page.locator('#dock [data-tab][data-extra]').evaluateAll(names);
const shown = (app: App) => app.page.locator('#dock [data-tab]:visible').evaluateAll(names);

async function firstVisit(app: App) {
  await app.open({ song: null });
  await app.page.keyboard.press('Escape');
  await expect(app.page.locator('#dock')).toBeVisible();
}

test('a newcomer sees three tools, and can ask for all of them', async ({ app, page }) => {
  await firstVisit(app);
  expect(await shown(app)).toEqual(FIRST);
  // Having been here once doesn't bring the rest in.
  await app.type('$: s("bd*4")');
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await shown(app)).toEqual(FIRST);

  await page.locator('#all-tools').click();
  expect(await shown(app)).toEqual([...FIRST, ...(await extra(app))]);
  await app.openTab('jam');
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await shown(app)).toEqual([...FIRST, ...(await extra(app))]);

  await page.locator('#all-tools').click();
  expect(await shown(app)).toEqual([...FIRST, 'jam']);
  await expect(page.locator('#dock-body')).toBeVisible();
});

test('the guide brings in a tool when it gets there', async ({ app, page }) => {
  await firstVisit(app);
  await app.type('drums: s("bd*4")\nbass: note("c2*4").s("sawtooth")\n');
  await app.openTab('quests');
  await page.locator('.guide-card [data-action="chords"]').first().click();
  await expect(page.locator('#dock [data-tab="chords"]')).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await shown(app)).toEqual([...FIRST, 'chords']);
});

test('somebody who was here before the tabs were sorted keeps every tool', async ({ app }) => {
  await app.open();
  expect(await shown(app)).toEqual([...FIRST, ...(await extra(app))]);
});
