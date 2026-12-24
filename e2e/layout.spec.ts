import type { Page } from '@playwright/test';
import { expect, test } from './app';

const SONG = `drums: s("bd*4, hh*8")
bass: note("<c2 c2 ab1 bb1>").struct("x*8").s("sawtooth")
chords: chord("<Cm Cm Ab Bb>").voicing().s("triangle").mask("<0!4 1!4>")
lead: note("c4 eb4 g4").s("triangle")
perc: s("~ rim")
`;
const TOOLS = ['quests', 'chords', 'jam', 'takes', 'sounds'];
const box = async (page: Page, css: string) => (await page.locator(css).boundingBox())!;

for (const [width, height] of [[1024, 768], [1280, 680], [1366, 768], [1920, 1080]]) {
  test(`${width}x${height}: the visuals lead, and nothing falls off the page`, async ({ app, page }) => {
    await page.setViewportSize({ width, height });
    await app.open({ song: SONG });
    await app.play();
    const pane = await box(page, '.stage-pane');
    expect((await box(page, '.stage')).height / pane.height).toBeGreaterThan(0.7);
    for (const row of await page.locator('.layer-panel__row:visible .layer-panel__mute').all()) await expect(row).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.layer-panel__row:visible')).toHaveCount(5);

    const status = await box(page, '.statusbar');
    const stages: number[] = [];
    for (const tool of TOOLS) {
      await app.openTab(tool);
      const body = await box(page, '#dock-body');
      expect(body.height, tool).toBeGreaterThan(180);
      expect(body.y + body.height, tool).toBeLessThanOrEqual(status.y + 1);
      stages.push(Math.round((await box(page, '.stage')).height));
    }
    // Switching tools doesn't move the visuals.
    expect(new Set(stages).size).toBe(1);
    expect(stages[0] / pane.height).toBeGreaterThan(0.35);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('a tool closes with a second click or its close button, and stays the way it was left', async ({ app, page }) => {
  await app.open({ song: SONG });
  const jam = page.locator('#dock [data-tab="jam"]');
  const body = page.locator('#dock-body');
  await expect(body).toBeHidden();
  await jam.click();
  await expect(body).toBeVisible();
  await page.reload();
  await expect(jam).toHaveAttribute('aria-selected', 'true');
  await jam.click();
  await expect(body).toBeHidden();
  await jam.click();
  await page.locator('#dock-collapse').click();
  await expect(jam).toBeFocused();
  await page.reload();
  await expect(app.editor).toBeVisible();
  await expect(body).toBeHidden();
});

test('the dividers move by mouse and keyboard, are remembered, and reset', async ({ app, page }) => {
  await app.open({ song: SONG });
  await app.openTab('chords');
  const start = { code: (await box(page, '.editor-pane')).width, tool: (await box(page, '#dock')).height };

  const line = await box(page, '.splitter-x');
  await page.mouse.move(line.x + line.width / 2, 300);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width / 2 - 150, 300, { steps: 3 });
  await page.mouse.up();
  await page.locator('.splitter-y').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');

  const moved = { code: (await box(page, '.editor-pane')).width, tool: (await box(page, '#dock')).height };
  expect(Math.abs(start.code - 150 - moved.code)).toBeLessThan(3);
  expect(moved.tool).toBeGreaterThan(start.tool + 30);

  await page.reload();
  await expect(page.locator('#dock-body')).toBeVisible();
  expect(Math.abs((await box(page, '.editor-pane')).width - moved.code)).toBeLessThan(2);
  expect(Math.abs((await box(page, '#dock')).height - moved.tool)).toBeLessThan(2);

  await page.locator('.splitter-x').dblclick({ position: { x: 4, y: 200 } });
  await page.locator('.splitter-y').dblclick();
  expect((await box(page, '.editor-pane')).width).toBeCloseTo(start.code, 0);
  expect((await box(page, '#dock')).height).toBeCloseTo(start.tool, 0);
});

test('the layer chips mute and solo', async ({ app, page }) => {
  await app.open({ song: SONG });
  await app.play();
  const bass = page.locator('.layer-panel__row').nth(1);
  await bass.locator('.layer-panel__mute').click();
  await expect(bass).toHaveClass(/is-silenced/);
  await page.locator('.layer-panel__clear').click();
  await expect(bass).not.toHaveClass(/is-silenced/);
});

test('the empty stage leads a beginner to the first quest, with the next step in view', async ({ app, page }) => {
  await page.setViewportSize({ width: 1280, height: 680 });
  await app.open({ song: SONG });
  await page.locator('[data-test="hint-quests"]').click();
  await expect.poll(() => app.code()).not.toBe(SONG);
  await expect(page.locator('[data-test="hint-quests"]')).toBeHidden();
  await expect(page.locator('.quest-hint')).toBeInViewport({ ratio: 1 });
});

test('the picture in Shape is in view on a laptop', async ({ app, page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await app.open();
  await app.openTab('shape');
  await expect(page.locator('.shp-plot').first()).toBeInViewport({ ratio: 1 });
});

for (const [width, height] of [[1280, 680], [1366, 768]]) {
  test(`${width}x${height}: every part of the timeline is in view next to the open guide`, async ({ app, page }) => {
    await page.setViewportSize({ width, height });
    await app.open({ song: SONG.replace(/\.mask\(.*\)/, '').replace(/perc: .*\n/, '') });
    await app.openTab('quests');
    await page.locator('.sm-form').selectOption('beat');
    await expect(page.locator('.sm-lane')).toHaveCount(4);
    const map = await box(page, '.songmap');
    const last = (await page.locator('.sm-lane').last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(map.y + map.height);
    expect((await box(page, '#dock-body')).height).toBeGreaterThan(130);
  });
}
