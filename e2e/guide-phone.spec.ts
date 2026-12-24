import { applySolution, questCode, quests } from '../src/quests/quests';
import { expect, test } from './app';

test('finishing the quests on a phone brings the next step on screen', async ({ app, page }) => {
  const last = quests.length - 1;
  const code = applySolution(questCode(last), last);
  await page.addInitScript(
    ([code, index]) => localStorage.setItem('smm:quests', JSON.stringify({ active: true, index, done: [], stash: null, questCode: code })),
    [code, last] as const,
  );
  await app.open({ song: code });
  await page.locator('#play').tap();
  await page.locator('[data-test="quests-make-mine"]').tap();
  const step = page.locator('.guide-card[data-step="yours"]');
  await expect(step.locator('h3')).toBeInViewport({ ratio: 1 });
  expect((await step.boundingBox())!.width).toBeGreaterThan(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
