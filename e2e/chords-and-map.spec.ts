import { encodeSong } from '../src/share/link';
import { expect, test, type App } from './app';

const SONG = `// four parts · C minor
drums: s("bd*4, hh*8")
bass: note("<c2 c2 ab1 bb1>").struct("x*8").s("sawtooth")
chords: chord("<Cm Cm Ab Bb>").voicing().s("triangle").mask("<0!4 1!4>")
const riff = "0 2 4 <7 5>"
lead: n(riff).scale("C4:minor:pentatonic").s("triangle")
`;

const layerColors = (app: App) =>
  app.page.locator('.layer-panel__row').evaluateAll((rows) => rows.slice(0, 4).map((r) => getComputedStyle(r.querySelector('.layer-panel__swatch')!).backgroundColor));
const mapColors = (app: App) => app.page.locator('.songmap button.sm-label').evaluateAll((labels) => labels.map((l) => getComputedStyle(l, '::before').backgroundColor));
const pickKey = (app: App, root: string) => app.page.locator('.chd select').first().selectOption(root);

test('moving the song to another key changes the pitches, keeps the rest, and is one undo', async ({ app }) => {
  await app.open({ song: SONG });
  await app.play();
  await app.openTab('chords');
  await pickKey(app, '9');
  await app.page.locator('.chd-move .primary').click();
  const moved = await app.code();
  expect(moved).toBe(
    SONG.replace('C minor', 'A minor')
      .replace('<c2 c2 ab1 bb1>', '<a1 a1 f1 g1>')
      .replace('<Cm Cm Ab Bb>', '<Am Am F G>')
      .replace('C4:minor', 'A3:minor'),
  );
  expect(await app.page.evaluate(() => localStorage.getItem('smm:code'))).toBe(moved);
  await app.makesSound();
  await app.editor.click();
  await app.shortcut('z');
  expect(await app.code()).toBe(SONG);
});

test('trying chords over the song quiets the parts they replace, also a soloed one, and gives them back', async ({ app }) => {
  await app.open({ song: SONG });
  await app.play();
  const chords = app.page.locator('.layer-panel__row').nth(2);
  await chords.locator('.layer-panel__solo').click();
  await app.openTab('chords');
  await app.page.locator('.chd-preset').first().click();
  await expect(chords).toHaveClass(/is-silenced/);
  await app.makesSound();
  await app.page.locator('.chd-play').click();
  await expect(chords).not.toHaveClass(/is-silenced/);
  await expect(chords.locator('.layer-panel__mute')).toHaveAttribute('aria-pressed', 'false');
  expect(await app.code()).toBe(SONG);
});

test('the timeline has the colours of the layers, before and after Play', async ({ app }) => {
  await app.open({ song: SONG });
  await app.page.locator('.sm-toggle').click();
  const before = await mapColors(app);
  expect(new Set(before).size).toBe(4);
  await app.play();
  expect(await layerColors(app)).toEqual(before);
  await app.page.waitForTimeout(700);
  expect(await mapColors(app)).toEqual(before);
});

test('the timeline plays from a bar', async ({ app }) => {
  await app.open({ song: SONG });
  const ruler = app.page.locator('.sm-ruler');
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.8, y: box.height / 2 } });
  await app.isPlaying();
  expect(await app.page.evaluate(() => (window as any).strudelEditor.repl.scheduler.now())).toBeGreaterThan(5.5);
});

test('neither the timeline nor inserted chords start a shared song', async ({ app, page }) => {
  await app.open({ path: `#${await encodeSong({ code: SONG, name: '', view: '' })}` });
  expect(await app.code()).toBe(SONG);
  await page.locator('.sm-ruler').click();
  await page.locator('.sm-block').first().click();
  await page.locator('.sm-lane .sm-block').first().click();
  await app.openTab('chords');
  await page.locator('.chd-tray button:visible').last().click();
  expect(await app.code()).toContain('chords2:');
  await app.isSilent();
  await app.isPlaying(false);
});

test('every view draws the song, and the stage keeps its share of a laptop screen', async ({ app, page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await app.open({ song: SONG });
  const bar = await page.locator('.topbar').boundingBox();
  await app.openTab('chords');
  await app.play();
  await page.locator('.sm-toggle').click();
  expect((await page.locator('.topbar').boundingBox())!.height).toBe(bar!.height);
  expect((await page.locator('.stage').boundingBox())!.height).toBeGreaterThan(160);
  const add = (await page.locator('.chd-tray button:visible').last().boundingBox())!;
  const status = (await page.locator('.statusbar').boundingBox())!;
  expect(add.y + add.height).toBeLessThanOrEqual(status.y);

  const views = await page.locator('#visual option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  for (const view of views.filter((v) => v !== 'off')) {
    await page.locator('#visual').selectOption(view);
    const colors = () => page.locator('#test-canvas').evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      const seen = new Set<number>();
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) seen.add((data[i] >> 5) * 64 + (data[i + 1] >> 5) * 8 + (data[i + 2] >> 5));
      return seen.size;
    });
    await expect.poll(colors, view).toBeGreaterThan(5);
  }
});
