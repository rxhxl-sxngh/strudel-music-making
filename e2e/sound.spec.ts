import { expect, test } from './app';

test('a song plays, makes sound, and stops', async ({ app, page }) => {
  await app.open();
  await app.isSilent();
  await app.play();
  await app.makesSound();
  await page.locator('#stop').click();
  await app.isPlaying(false);
  await app.isSilent();
});

test('sampled drums make sound', async ({ app }) => {
  await app.open({ song: '$: s("bd*8")' });
  await app.play();
  await app.makesSound();
});

test('an edit is heard after Ctrl+Enter', async ({ app, page }) => {
  await app.open({ song: '$: silence' });
  await app.play();
  await app.isSilent();
  await app.type('$: note("c3*8").s("sawtooth")');
  await page.keyboard.press('Control+Enter');
  await app.makesSound();
});

test('broken code reports an error and the app recovers', async ({ app, page }) => {
  await app.open({ song: '$: note("c3*4").s("sawtooth"' });
  await page.locator('#play').click();
  await expect(page.locator('#status')).toHaveClass(/error/);
  await app.type('$: note("c3*4").s("sawtooth")');
  await app.play();
  await expect(page.locator('#status')).not.toHaveClass(/error/);
  await app.makesSound();
});

for (const sites of ['down', 'hanging'] as const) {
  test.describe(`sample sites ${sites}`, () => {
    test.use({ sites });
    test('synths still play', async ({ app }) => {
      await app.open();
      await app.play();
      await app.makesSound();
    });
  });
}
