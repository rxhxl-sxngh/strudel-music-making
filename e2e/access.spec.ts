import AxeBuilder from '@axe-core/playwright';
import { expect, test, type App } from './app';

/*
 * For people who use the app without a mouse, without seeing it or without
 * telling its colours apart. The first tests let axe look for known barriers;
 * the others are about what no tool can see: whether the keyboard gets
 * everywhere and back, and whether changes are said out loud.
 */

const SONG = `drums: s("bd*4, hh*8")
bass: note("<c2 eb2>*4").s("sawtooth").lpf(600)
`;

async function noBarriers({ page }: App, what: string) {
  const { violations } = await new AxeBuilder({ page })
    // While a song plays the editor keeps swapping its elements, which axe can't follow.
    .exclude((await page.evaluate(() => (window as any).strudelEditor.repl.scheduler.started)) ? '#editor' : '#none')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  const found = violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
  expect(found, what).toEqual([]);
}

const announced = ({ page }: App, text: string | RegExp) => expect(page.locator('[data-test="announcer"]')).toContainText(text);

test('no known barriers on a first visit, at rest and while playing', async ({ app, page }) => {
  await app.open({ song: null });
  await expect(page.locator('.starter-dialog')).toBeVisible();
  await noBarriers(app, 'the first window');
  await page.keyboard.press('Escape');
  await noBarriers(app, 'at rest');
  await app.play();
  await expect(page.locator('.layer-panel__row').first()).toBeVisible();
  await expect(page.locator('#stage-hint')).toBeHidden();
  await noBarriers(app, 'playing');
});

test('no known barriers in an open timeline, also for a song put together with arrange()', async ({ app, page }) => {
  await app.open({ song: `const beat = s("bd*4")\nconst low = note("c2*4").s("sawtooth")\nconst high = note("c5*8").s("triangle")\narrange([2, stack(beat, low)], [2, stack(beat, low, high)])` });
  await app.play();
  await page.locator('.sm-toggle').click();
  await expect(page.locator('.sm-lane')).toHaveCount(3);
  await expect(page.locator('#stage-hint')).toBeHidden();
  await noBarriers(app, 'the timeline');
  // Along the cells to a section where the part plays, and into the code that says so.
  await page.locator('.sm-lane').nth(2).locator('.sm-block').first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(app.editor).toBeFocused();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('high');
});

test('no known barriers in the tools and a quest', async ({ app, page }) => {
  await app.open({ song: SONG });
  for (const [tool, ready] of [
    ['sounds', '.snd-pad, [class^="snd-"]'],
    ['shape', '.shp-step'],
    ['chords', '.chd-card'],
    ['jam', '.jam-keys'],
    ['takes', '.takes-intro, .takes-empty'],
  ]) {
    await app.openTab(tool);
    await expect(page.locator(ready).first()).toBeVisible();
    await noBarriers(app, tool);
  }
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  await expect(page.locator('.quest-lane').first()).toBeVisible();
  await noBarriers(app, 'a quest');
});

test('no known barriers in a mistake, a card and the stage', async ({ app, page }) => {
  await app.open({ song: '$: s("bdd*4")\n' });
  await app.play();
  await expect(page.locator('[data-test="mistake"]')).toBeVisible();
  await page.locator('#stop').click();
  await app.isPlaying(false);
  await noBarriers(app, 'a mistake');
  await app.editor.focus();
  await page.keyboard.press('F1');
  await expect(page.locator('.cc-card')).toBeVisible();
  await noBarriers(app, 'a card');
  await page.keyboard.press('Escape');
  await page.locator('#harmony').click();
  await page.locator('#stage-mode').click();
  await expect(page.locator('.stage-mode')).toBeVisible();
  await noBarriers(app, 'the stage');
});

test('the tools are one Tab stop, and the arrow keys move along them', async ({ app, page }) => {
  await app.open({ song: SONG });
  const tab = (name: string) => page.locator(`#dock [data-tab="${name}"]`);
  await tab('quests').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('sounds')).toBeFocused();
  await page.keyboard.press('End');
  await expect(tab('takes')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(tab('quests')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('#all-tools')).toBeFocused();
});

test('a mistake can be found and repaired with the keyboard alone', async ({ app, page }) => {
  await app.open({ song: '$: s("bdd*4")\n' });
  await app.editor.focus();
  await app.shortcut('Enter');
  const fix = page.locator('[data-test="mistake-fix"]').first();
  await expect(fix).toBeVisible();
  await expect(page.locator('#status')).toHaveAttribute('role', 'status');
  // Out of the editor, past the button that hides the note.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(fix).toBeFocused();
  await expect(fix).toHaveAccessibleDescription(/bdd/);
  await page.keyboard.press('Enter');
  await expect.poll(() => app.code()).not.toContain('bdd');
  await expect(app.editor).toBeFocused();
});

test('changing a number and playing it are said out loud', async ({ app, page }) => {
  await app.open({ song: '$: note("c2*4").s("sawtooth").lpf(600)\n' });
  await app.play();
  await app.editor.focus();
  await app.shortcut('End');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Alt+Equal');
  const lpf = async () => (await app.code()).match(/lpf\((\d+)\)/)![1];
  await expect.poll(lpf).not.toBe('600');
  await announced(app, await lpf());
});

test('quest results are said out loud, and the focus stays in the quest', async ({ app, page }) => {
  await app.open({ song: SONG });
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  await app.isPlaying();
  await announced(app, /\d of \d/);
  const hint = page.locator('.quest-hint');
  while (!(await page.locator('.quest-help pre').isVisible())) await hint.click();
  const answer = page.locator('.quest-help button');
  await answer.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.quest-verdict')).toHaveClass(/pass/);
  // Everything around it was drawn anew.
  await expect(answer).toBeFocused();
  await announced(app, (await page.locator('.quest-verdict').textContent())!.slice(0, 20));
});

test('leaving a card, a panel or the stage goes back to where it was opened', async ({ app, page }) => {
  await app.open({ song: SONG });
  for (const id of ['#share', '#stage-mode']) {
    const button = page.locator(id);
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  const link = page.locator('.quest-card').first();
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.cc-card')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
});

test('layers can be found in the code, muted and heard alone from the keyboard', async ({ app, page }) => {
  await app.open({ song: SONG });
  await app.play();
  const layers = page.locator('#layers');
  await layers.getByRole('button', { name: /mute bass/i }).press('Enter');
  await expect(layers.getByRole('button', { name: /mute bass/i })).toHaveAttribute('aria-pressed', 'true');
  await layers.getByRole('button', { name: 'bass', exact: true }).press('Enter');
  await expect(app.editor).toBeFocused();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('note("<c2');
});

test('the keyboard stays on its layer when a loop makes more of them', async ({ app, page }) => {
  const loop = (waves: string) => `for (const wave of [${waves}]) {\n  $: note("c3*2").s(wave)\n}`;
  await app.open({ song: loop('"sine", "square"') });
  await app.play();
  const mute = page.locator('#layers').getByRole('button', { name: /mute square/i });
  await mute.press('Enter');
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  // Played from code, since clicking or typing would move the focus.
  await page.evaluate((code) => {
    const { strudelEditor: s } = window as any;
    s.editor.dispatch({ changes: { from: 0, to: s.editor.state.doc.length, insert: code } });
    return s.evaluate();
  }, loop('"sawtooth", "sine", "square"'));
  await expect(page.locator('.layer-panel__row:visible')).toHaveCount(3);
  await expect(mute).toBeFocused();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
});

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('a first visit starts with the visual that stands still', async ({ app, page }) => {
    await app.open({ song: null });
    await expect(page.locator('#visual')).toHaveValue('orbit');
  });
});
