import { encodeSong } from '../src/share/link';
import { expect, test, type App } from './app';

const SONG = `setcpm(120/4)
drums: s("bd*4, hh*8").gain(.7)
const riff = "c2 eb2 f2 g2"
bass: note(riff).s("sawtooth").lpf(700).gain(.8)
pad: note("c3").s("triangle").delay(.3).delaytime(.2)
`;

const layer = (app: App, name: string) => app.page.locator('.shp-layer', { hasText: name });
const stage = (app: App, id: string) => app.page.locator(`.shp-step[data-stage="${id}"]`);
const slider = (app: App, param: string) => app.page.locator(`.shp input[data-param="${param}"]`);
const bassLine = async (app: App) => (await app.code()).slice(SONG.indexOf('bass:')).split('\npad:')[0];

async function openShaper(app: App, song = SONG) {
  await app.open({ song });
  await app.openTab('shape');
  await layer(app, 'bass').click();
  await expect(layer(app, 'bass')).toHaveAttribute('aria-pressed', 'true');
}

async function drag(app: App, handle: string, dx: number, dy: number, drop = true) {
  const knob = app.page.locator(`.shp-knob[data-handle="${handle}"] .shp-dot`);
  await knob.scrollIntoViewIfNeeded();
  const box = (await knob.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  await app.page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await app.page.mouse.move(x + dx, y + dy, { steps: 4 });
  if (drop) await app.page.mouse.up();
}

test('dragging the filter while it plays changes that layer only, is heard, and is one undo', async ({ app, page }) => {
  await openShaper(app);
  await stage(app, 'filter').click();
  await app.play();
  await drag(app, 'lpf', -80, 0);
  const line = await bassLine(app);
  const cutoff = Number(/\.lpf\((\d+)\)/.exec(line)![1]);
  expect(cutoff).toBeGreaterThan(40);
  expect(cutoff).toBeLessThan(400);
  expect(await app.code()).toBe(SONG.replace('lpf(700)', `lpf(${cutoff})`));
  await expect.poll(() => page.evaluate(() => localStorage.getItem('smm:code'))).toBe(await app.code());
  // The running song has the new value, not only the text.
  const heard = () => page.evaluate(() => (window as any).strudelEditor.repl.scheduler.pattern.queryArc(0, 1).map((h: any) => h.value.cutoff).filter(Boolean));
  await expect.poll(heard).toEqual([cutoff, cutoff, cutoff, cutoff]);
  await app.makesSound();
  await app.editor.click();
  await page.keyboard.press('ControlOrMeta+z');
  expect(await app.code()).toBe(SONG);
});

test('dragging the volume shape writes an envelope next to the sound, and Escape takes it back', async ({ app, page }) => {
  await openShaper(app);
  await drag(app, 'decay', 60, 40);
  expect(await bassLine(app)).toMatch(/\.decay\(\.\d+\)\.sustain\(\.\d+\)/);
  const before = await app.code();
  await drag(app, 'attack', 50, 0, false);
  expect(await app.code()).toContain('.attack(');
  await page.keyboard.press('Escape');
  expect(await app.code()).toBe(before);
  await page.mouse.up();
  expect(await app.code()).toBe(before);
});

test('a slider works from the keyboard, and typing in the code moves the slider', async ({ app, page }) => {
  await openShaper(app);
  await stage(app, 'reverb').click();
  await slider(app, 'room').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(slider(app, 'room')).toBeFocused();
  expect(await bassLine(app)).toContain('.room(.2)');
  await page.waitForTimeout(500);
  await app.type(SONG.replace('.lpf(700)', '.lpf(700).room(.6)'));
  // The cursor ended up in the last layer, and the shaper went along.
  await expect(layer(app, 'pad')).toHaveAttribute('aria-pressed', 'true');
  await layer(app, 'bass').click();
  await expect(slider(app, 'room')).toHaveValue('0.6');
});

test('a word sets the sound, plays it, and a step can be taken out again', async ({ app, page }) => {
  await openShaper(app);
  const plucky = page.locator('.shp-word[data-word="plucky"]');
  await expect(plucky).toHaveAttribute('aria-pressed', 'false');
  await plucky.click();
  await expect(plucky).toHaveAttribute('aria-pressed', 'true');
  expect(await bassLine(app)).toContain('.decay(.15).sustain(0)');
  await app.makesSound();
  await app.isPlaying(false);
  await page.locator('.shp-remove').click();
  expect(await app.code()).toBe(SONG);
});

test('layers that fight over the one echo get told, and one press gives this layer its own', async ({ app, page }) => {
  await openShaper(app, SONG.replace('.lpf(700)', '.lpf(700).delay(.5)'));
  await stage(app, 'echo').click();
  await page.locator('.shp-own').click();
  expect(await bassLine(app)).toContain('.orbit(2)');
  await expect(page.locator('.shp-own')).toHaveCount(0);
});

test('half-typed code pauses the shaper instead of breaking it', async ({ app, page }) => {
  await openShaper(app);
  await app.type(SONG.replace('.lpf(700)', '.lpf(70'));
  await expect(page.locator('.shp')).toHaveClass(/stale/);
  await app.type(SONG);
  await expect(page.locator('.shp')).not.toHaveClass(/stale/);
});

test('shaping never starts a shared song', async ({ app, page }) => {
  await app.open({ path: `#${await encodeSong({ code: SONG, name: '', view: '' })}` });
  await app.openTab('shape');
  await layer(app, 'bass').click();
  await expect(page.locator('.shp-hear')).toBeDisabled();
  await page.locator('.shp-word[data-word="soft"]').click();
  expect(await bassLine(app)).toContain('.attack(.15)');
  await app.isSilent();
});
