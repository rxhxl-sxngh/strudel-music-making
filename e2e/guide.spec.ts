import { applySolution, questCode, sets } from '../src/quests/quests';
import { encodeSong } from '../src/share/link';
import { expect, test, type App } from './app';

const LAST = sets[0].last;
const LOOP = `setcpm(120/4)
drums: s("bd*4, ~ sn ~ sn")
bass: note("<d2 d2 f2 g2>").s("sawtooth").lpf(400)
chords: chord("<Dm Dm F G>").voicing().s("triangle")
lead: n("0 3 2 ~").scale("D4:minor").s("square")
`;

const card = (app: App, step?: string) => app.page.locator(step ? `.guide-card[data-step="${step}"]` : '.guide-card');
const undo = async (app: App) => {
  await app.editor.click();
  await app.page.keyboard.press('ControlOrMeta+z');
};

/** Somebody about to solve the last quest, with a song of their own waiting behind it. */
async function atLastQuest(app: App) {
  const code = questCode(LAST);
  await app.page.addInitScript(
    ([code, index]) => {
      if (sessionStorage.getItem('test:quest')) return;
      sessionStorage.setItem('test:quest', '1');
      localStorage.setItem('smm:quests', JSON.stringify({ active: true, index, done: [], stash: '// waiting\n$: s("bd")', questCode: code }));
    },
    [code, LAST] as const,
  );
  await app.open({ song: code });
  await app.openTab('quests');
}

test('the last quest leads into a song of your own', async ({ app, page }) => {
  await atLastQuest(app);
  await expect(card(app)).toHaveCount(0);
  const solved = applySolution(questCode(LAST), LAST);
  await app.type(solved);
  await app.play();
  // Coming back later offers the same way on, without a sound.
  await expect(page.locator('[data-test="quests-make-mine"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-test="quests-make-mine"]')).toBeVisible();
  await app.isPlaying(false);
  await app.play();
  await page.locator('[data-test="quests-make-mine"]').click();

  await expect(card(app, 'yours').locator('h3')).toBeInViewport({ ratio: 1 });
  const mine = await app.code();
  expect(mine).toBe(solved.replace('// Quest song', '// My song'));
  await app.isPlaying();

  // The song that was put aside for the quests isn't lost, and the new one survives a reload.
  await page.reload();
  await expect(card(app, 'yours')).toBeVisible();
  expect(await app.code()).toBe(mine);
  await page.locator('#new-song').click();
  await page.locator('.starter-earlier-song').first().click();
  await expect.poll(() => app.code()).toContain('// waiting');
});

test('after the twelfth quest, a second set starts a new song and keeps the first', async ({ app, page }) => {
  await atLastQuest(app);
  const solved = applySolution(questCode(LAST), LAST);
  await app.type(solved);
  await app.play();
  await page.locator('[data-test="quests-next-set"]').click();
  await expect.poll(() => app.code()).toBe(questCode(LAST + 1));
  await app.type(applySolution(questCode(LAST + 1), LAST + 1));
  await app.play();
  await expect(page.locator('.quest-verdict.pass')).toBeVisible();
  await expect(page.locator('.quest-step.done')).toHaveCount(1);
  // The other set can be looked at without leaving this one.
  await page.locator('[data-test="quests-other-set"]').click();
  await expect(page.locator('.quest-step.done')).toHaveCount(1);
  expect(await app.code()).toContain(sets[1].mark);

  await page.locator('#new-song').click();
  const earlier = page.locator('.starter-earlier-song').first();
  await earlier.click();
  await expect.poll(() => app.code()).toBe(solved);
});

test('progress saved before there was a second set carries over', async ({ app, page }) => {
  const song = applySolution(questCode(LAST), LAST);
  await page.addInitScript(
    ([saved]) => {
      if (!localStorage.getItem('smm:quests')) localStorage.setItem('smm:quests', saved);
    },
    [JSON.stringify({ active: false, away: false, shared: false, index: LAST, done: sets[0].quests.map((q) => q.id), stash: null, questCode: song })],
  );
  await app.open({ song: LOOP });
  await app.openTab('quests');
  // Someone who stops here has the next step for their own song on top, as before.
  await expect(card(app, 'arrange')).toBeVisible();
  await page.locator('[data-test="quests-start"]').click();
  await expect.poll(() => app.code()).toBe(questCode(LAST + 1));
  await page.locator('[data-test="quests-leave"]').click();
  await expect.poll(() => app.code()).toBe(LOOP);
  await page.reload();
  await app.openTab('quests');
  await page.locator('[data-test="quests-start"]').click();
  await expect.poll(() => app.code()).toBe(questCode(LAST + 1));
});

test('it follows the code, however the change is made', async ({ app, page }) => {
  await app.open({ song: LOOP });
  await app.openTab('quests');
  await expect(card(app, 'arrange')).toBeVisible();
  await app.type(LOOP.replace('lead:', '_lead:'));
  await expect(card(app, 'melody')).toBeVisible();
  // Broken code in between keeps the last suggestion.
  await app.type(LOOP.replace('lead:', '_lead:') + 'x: note("');
  await page.waitForTimeout(600);
  await expect(card(app, 'melody')).toBeVisible();
  await app.type(LOOP);
  await expect(card(app, 'arrange')).toBeVisible();
  await expect(page.locator('.guide-won')).not.toBeEmpty();
});

test('laying the song out on the timeline moves the guide on', async ({ app, page }) => {
  await app.open({ song: LOOP });
  await app.openTab('quests');
  await app.play();
  await card(app, 'arrange').locator('[data-action="timeline"]').click();
  await expect(page.locator('.sm-form')).toBeFocused();
  await page.locator('.sm-form').selectOption('beat');
  expect(await app.code()).toContain('.mask(');
  await expect(card(app, 'variation')).toBeVisible();
});

test('a one-line change is written into the code, heard, and one undo away', async ({ app }) => {
  await app.open({ song: LOOP });
  await app.openTab('quests');
  await app.play();
  await app.page.locator('.guide-others [data-step="variation"]').click();
  await card(app, 'variation').locator('[data-action="edit"]').first().click();
  expect(await app.code()).toBe(LOOP.replace('~ sn ~ sn")', '~ sn ~ sn")\n  .lastOf(4, x => x.ply(2))'));
  await expect(card(app, 'variation')).toHaveCount(0);
  await app.makesSound();
  await undo(app);
  expect(await app.code()).toBe(LOOP);
});

test('steps can be waved off for one song, down to the finish, and brought back', async ({ app, page }) => {
  await app.open({ song: LOOP });
  await app.openTab('quests');
  for (const step of ['arrange', 'variation', 'contrast', 'movement']) await card(app, step).locator('[data-test="guide-skip"]').click();
  await expect(card(app, 'finish')).toBeVisible();
  await page.reload();
  await app.openTab('quests');
  await expect(card(app, 'finish')).toBeVisible();
  await card(app, 'finish').locator('[data-action="share"]').click();
  await expect(page.locator('.share-url')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.guide-back').click();
  await expect(card(app, 'arrange')).toBeVisible();

  await card(app, 'arrange').locator('[data-test="guide-skip"]').click();
  await page.locator('#new-song').click();
  await page.locator('.starter-card').first().click();
  await expect(card(app, 'yours')).toBeVisible();
  await expect(page.locator('.guide-back')).toHaveCount(0);
});

test('taking a step does not start a shared song', async ({ app, page }) => {
  await app.open({ path: `#${await encodeSong({ code: LOOP, name: '', view: '' })}` });
  await app.openTab('quests');
  await page.locator('.guide-others [data-step="variation"]').click();
  await card(app, 'variation').locator('[data-action="edit"]').first().click();
  expect(await app.code()).toContain('.lastOf(');
  await app.isPlaying(false);
  await app.isSilent();
});

test('code typed into a quest but never run is not run by a reload', async ({ app, page }) => {
  await atLastQuest(app);
  await app.type(applySolution(questCode(LAST), LAST));
  await page.reload();
  await expect(page.locator('.quest-ghost .quest-lane').first()).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.locator('[data-test="quests-make-mine"]')).toHaveCount(0);
});
