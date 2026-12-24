import { expect, test, type App } from './app';

const LOOP = `// my tune
drums: s("bd*4")
bass: note("c2*4").s("sawtooth")
chords: chord("<Cm Ab>").voicing().s("triangle")
`;
const SONG = `// song: Intro 2, Drop 4

drums: s("bd*4")
  .mask("<0!2 1!4>")
bass: note("c2*4").s("sawtooth")
`;
const cell = (app: App, lane: number, section: number) => app.page.locator('.sm-lane').nth(lane).locator('.sm-block').nth(section);
const open = async (app: App) => {
  if (!(await app.page.locator('.sm-lane').count())) await app.page.locator('.sm-toggle').click();
};
const now = (app: App) => app.page.evaluate(() => (window as any).strudelEditor.repl.scheduler.now());
/** What the running song plays in a bar, by the start of each part's code. */
const parts = (app: App, bar: number) =>
  app.page.evaluate((b) => new Set((window as any).strudelEditor.repl.scheduler.pattern.queryArc(b, b + 1).map((h: any) => h.context.layer?.name)).size, bar);

test('a form turns the loop into sections in the code, from the top, and is one undo', async ({ app, page }) => {
  await app.open({ song: LOOP });
  await app.play();
  await page.locator('.sm-form').selectOption('club');
  const code = await app.code();
  expect(code).toMatch(/^\/\/ song: Intro 16, Build 8, /);
  expect(code.match(/\.mask\("</g)).toHaveLength(3);
  await expect(page.locator('.sm-lane')).toHaveCount(3);
  await expect.poll(() => parts(app, 0)).toBe(1);
  expect(await parts(app, 30)).toBe(3);
  expect(await page.evaluate(() => localStorage.getItem('smm:code'))).toBe(code);
  await app.editor.click();
  await app.shortcut('z');
  expect(await app.code()).toBe(LOOP);
});

test('a cell writes to the code and is heard, and typing in the code moves the cell', async ({ app }) => {
  await app.open({ song: SONG });
  await open(app);
  await expect(cell(app, 1, 0)).toHaveAttribute('aria-pressed', 'true');
  await cell(app, 1, 0).click();
  expect(await app.code()).toBe(SONG.trimEnd() + '\n  .mask("<0!2 1!4>")\n');
  await expect(cell(app, 1, 0)).toHaveAttribute('aria-pressed', 'false');
  await app.type(SONG.replace('<0!2 1!4>', '<1!2 0!4>'));
  await expect(cell(app, 0, 0)).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(app, 0, 1)).toHaveAttribute('aria-pressed', 'false');

  await app.play();
  expect(await parts(app, 2)).toBe(1);
  await cell(app, 0, 1).click();
  await expect.poll(() => parts(app, 2)).toBe(2);
});

test('sections can be jumped to and stretched', async ({ app, page }) => {
  await app.open({ song: SONG });
  await open(app);
  await app.play();
  await page.locator('.sm-sections .sm-block').nth(1).click();
  await expect.poll(() => now(app)).toBeGreaterThanOrEqual(2);
  await page.locator('.sm-tools button').nth(1).click();
  expect(await app.code()).toContain('// song: Intro 2, Drop 8\n\ndrums: s("bd*4")\n  .mask("<0!2 1!8>")');
  await expect(page.locator('.sm-tools button').nth(1)).toBeFocused();
});

test('the keyboard moves along the cells and keeps its place', async ({ app, page }) => {
  await app.open({ song: SONG });
  await open(app);
  await cell(app, 0, 0).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(cell(app, 0, 1)).toHaveAttribute('aria-pressed', 'false');
  await expect(cell(app, 0, 1)).toBeFocused();
});

test('code that is broken is left alone, and the timeline says why', async ({ app, page }) => {
  await app.open({ song: SONG });
  await open(app);
  const broken = SONG + 'lead: note("c4';
  await app.type(broken);
  await cell(app, 0, 0).click();
  await expect(page.locator('.sm-note')).toBeVisible();
  expect(await app.code()).toBe(broken);
});

/** What the Arrange panel used to keep in the browser. */
const old = (enabled: boolean) =>
  JSON.stringify({
    enabled,
    templateId: 'beat',
    sections: [{ name: 'Intro', bars: 4, energy: 0.3 }, { name: 'A', bars: 8, energy: 0.6 }],
    cells: { drums: [false, true], bass: [true, true], chords: [true, false] },
    edited: { drums: true },
  });
const seed = (app: App, enabled: boolean) =>
  app.page.addInitScript((text) => {
    if (sessionStorage.getItem('test:arrange')) return;
    sessionStorage.setItem('test:arrange', '1');
    localStorage.setItem('smm:arrange', text);
    localStorage.setItem('smm:tool', 'arrange');
  }, old(enabled));

test('an arrangement from before, switched on, ends up in the code once', async ({ app, page }) => {
  await seed(app, true);
  await app.open({ song: LOOP });
  await expect(page.locator('.sm-note')).toBeVisible();
  const code = await app.code();
  expect(code).toContain('// song: Intro 4, A 8\n');
  expect(code).toContain('drums: s("bd*4")\n  .mask("<0!4 1!8>")');
  expect(code).toContain('.s("triangle")\n  .mask("<1!4 0!8>")');
  await page.reload();
  await expect(app.editor).toBeVisible();
  expect(await app.code()).toBe(code);
  await expect(page.locator('.sm-note')).toBeHidden();
});

test('one that was switched off waits among the earlier songs', async ({ app, page }) => {
  await seed(app, false);
  await app.open({ song: LOOP });
  expect(await app.code()).toBe(LOOP);
  await expect(page.locator('.sm-note')).toBeVisible();
  await page.locator('#new-song').click();
  await page.locator('.starter-earlier-song').first().click();
  await expect.poll(() => app.code()).toContain('// song: Intro 4, A 8');
});
