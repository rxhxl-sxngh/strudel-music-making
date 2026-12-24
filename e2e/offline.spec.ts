import type { Page } from '@playwright/test';
import { encodeSong } from '../src/share/link';
import { expect, OWN_SONG, test as base, type App } from './app';
import { Site } from './releases';

const test = base.extend<{ site: Site }>({
  site: async ({}, use) => {
    const site = await new Site().start();
    await use(site);
    site.stop();
  },
});
test.use({ serviceWorkers: 'allow' });
/** Chrome may let the previous worker sit idle for 30 seconds before the next one takes over. */
const HANDOVER = { timeout: 45_000 };
test.setTimeout(100_000);

const missing = (page: Page) => page.locator('[data-test="missing-sounds"]');
const newVersion = (page: Page) => page.locator('[data-test="new-version"]');
const version = (page: Page) => page.evaluate(() => Number(document.querySelector<HTMLMetaElement>('meta[name="build"]')!.content.split('v')[1]));

async function visit(app: App, site: Site, song = OWN_SONG) {
  await app.page.addInitScript((code) => {
    if (location.protocol === 'http:' && !localStorage.getItem('smm:code')) localStorage.setItem('smm:code', code);
  }, song);
  await app.page.goto(site.url, { waitUntil: 'domcontentloaded' });
  await expect(app.editor).toBeVisible();
}

/** The worker is in charge, and has stored this version. */
const stored = (page: Page, version: number) =>
  expect
    .poll(() => page.evaluate(async () => (navigator.serviceWorker.controller ? (await caches.keys()).filter((k) => k.startsWith('smm:app:')).map((k) => k.split('v').at(-1)) : [])), { timeout: 20_000 })
    .toContain(String(version));

/** Have the browser look for a new version, as it does when the app is opened. */
const look = (page: Page) => page.evaluate(async () => void (await (await navigator.serviceWorker.getRegistration())!.update()));

/** Nothing is being downloaded any more. */
const downloaded = (page: Page) => expect.poll(() => page.evaluate(async () => !(await navigator.serviceWorker.getRegistration())!.installing)).toBe(true);

/** All files of this version are stored; index.html goes in last. */
const whole = (page: Page, version: number) =>
  page.evaluate(async (v) => {
    const name = (await caches.keys()).find((k) => k.startsWith('smm:app:') && k.endsWith(`v${v}`));
    return !!name && !!(await caches.match(new URL('index.html', location.href).href, { cacheName: name }));
  }, version);

/** Close the app and open it again, which is when a worker that was still waiting takes over. */
async function reopen(page: Page, site: Site) {
  await page.goto('about:blank');
  await page.waitForTimeout(500);
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
}

const drums = (site: Site, sound = 'mydrum') => `samples({ mydrum: ['a.wav'], other: ['b.wav'] }, '${site.soundsUrl}')\n$: s("${sound}*8")\n`;

test('after one visit the app opens and plays without a connection', async ({ app, page, site }) => {
  await visit(app, site, drums(site));
  await app.play();
  await app.makesSound();
  await stored(page, 1);
  await expect.poll(() => page.evaluate(async (url) => !!(await caches.match(url)), `${site.soundsUrl}a.wav`)).toBe(true);

  site.connect(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(app.editor).toBeVisible();
  await app.play();
  await app.makesSound();
  await expect(missing(page)).toBeHidden();
  // A part that loads later.
  await (await app.topBarControl('#stage-mode')).click();
  await expect(page.locator('.stage-mode')).toBeVisible();
});

test('a sound that was never used is named, and comes in with the connection', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  site.connect(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await app.type(drums(site, 'other'));
  await app.play();
  await expect(missing(page)).toContainText('other');
  await app.isSilent();
  site.connect(true);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(missing(page)).toBeHidden();
  await app.makesSound();
});

test('a new version waits while a song plays, and keeps the song', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await app.play();
  const typed = '$: note("e3*4").s("sawtooth").gain(.8) // not run yet';
  await app.type(typed);

  site.version = 2;
  await look(page);
  await expect(newVersion(page)).toBeVisible(HANDOVER);
  await app.isPlaying();
  await app.makesSound();
  expect(await version(page)).toBe(1);

  await page.locator('[data-test="switch-version"]').click();
  await expect.poll(() => version(page).catch(() => 0)).toBe(2);
  await expect(app.editor).toBeVisible();
  expect(await app.code()).toBe(typed);
  await expect(newVersion(page)).toBeHidden();
});

test('opening the app after a release gives the new version', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await page.goto('about:blank');
  site.version = 2;
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  // Nothing was touched yet, so it may switch by itself. If the new worker took long to start, the next opening does it.
  await expect.poll(async () => (await version(page).catch(() => 0)) === 2 || (await newVersion(page).isVisible()), HANDOVER).toBe(true);
  if ((await version(page)) === 1) await reopen(page, site);
  expect(await version(page)).toBe(2);
  await expect(app.editor).toBeVisible();
  // And the old files go.
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('smm:app:')).length)).toBe(1);
});

test('an open page keeps the files of its own version', async ({ app, page, context, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await page.mouse.click(5, 5);
  const [old] = await page.evaluate(() => caches.keys().then((keys) => keys.filter((k) => k.startsWith('smm:app:'))));
  site.version = 2;
  await look(page);
  await expect(newVersion(page)).toBeVisible(HANDOVER);
  const other = await context.newPage();
  await other.goto(site.url, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => version(other).catch(() => 0)).toBe(2);
  await other.waitForTimeout(1500);
  expect(await page.evaluate(() => caches.keys())).toContain(old);
});

test('a release that is only half there changes nothing', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  site.version = 2;
  site.gone = /manifest/;
  await look(page).catch(() => {});
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(app.editor).toBeVisible();
  expect(await version(page)).toBe(1);
  site.gone = /^$/;
  // A page nobody has touched would switch right away.
  await page.mouse.click(5, 5);
  await expect(async () => {
    // The browser's own check may still be busy failing, and asking then only joins it. So ask again if nothing came.
    await look(page);
    expect(await whole(page, 2)).toBe(true);
  }).toPass({ timeout: 20_000 });
  await downloaded(page);
  await reopen(page, site);
  expect(await version(page)).toBe(2);
});

test('a page that opens while a new version is being stored leaves its files alone', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await page.mouse.click(5, 5);
  let arrive = () => {};
  site.held = new Promise((resolve) => (arrive = resolve));
  site.slow = /manifest/;
  site.version = 2;
  void look(page).catch(() => {});
  await stored(page, 2);
  // What every page asks for once it has started.
  await page.evaluate(() => navigator.serviceWorker.controller!.postMessage({ type: 'tidy' }));
  await page.waitForTimeout(500);
  arrive();
  await downloaded(page);
  site.connect(false);
  await reopen(page, site);
  await expect(app.editor).toBeVisible();
  expect(await version(page)).toBe(2);
});

test('a version that is stored survives being installed again without success', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await page.mouse.click(5, 5);
  site.gone = /index\.html/;
  // The same version at another address is a new installation to the browser, as happens by itself now and then.
  await page.evaluate(() => navigator.serviceWorker.register('./sw.js?again', { updateViaCache: 'none' }).catch(() => {}));
  await downloaded(page);
  site.connect(false);
  await reopen(page, site);
  await expect(app.editor).toBeVisible();
  expect(await whole(page, 1)).toBe(true);
});

test('a release can switch it all off', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  site.version = 2;
  site.switchedOff = true;
  await page.mouse.click(5, 5);
  await look(page);
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length), HANDOVER).toBe(0);
  expect(await app.code()).toBe(OWN_SONG);
  await page.goto('about:blank');
  // From the network again: whatever the server has is what opens.
  site.version = 3;
  await page.goto(`${site.url}?fresh`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => version(page).catch(() => 0)).toBe(3);
});

test('a shared link opens offline and waits for Play', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  site.connect(false);
  await page.goto('about:blank');
  const shared = '$: note("c4 e4").s("sawtooth").gain(.8) // a gift\n';
  await page.goto(`${site.url}#${await encodeSong({ code: shared, name: 'A gift', view: '' })}`, { waitUntil: 'domcontentloaded' });
  await expect(app.editor).toBeVisible();
  expect(await app.code()).toBe(shared);
  await expect(page.locator('[data-test="shared-play"]')).toBeVisible();
  await app.isSilent();
  await app.isPlaying(false);
  await app.play();
  await app.makesSound();
});

test('a new version does not take a shared song away before it is played', async ({ app, page, site }) => {
  await visit(app, site);
  await stored(page, 1);
  await page.goto('about:blank');
  site.version = 2;
  const shared = '$: note("c4 e4").s("sawtooth") // a gift\n';
  await page.goto(`${site.url}#${await encodeSong({ code: shared, name: 'A gift', view: '' })}`, { waitUntil: 'domcontentloaded' });
  await expect(newVersion(page)).toBeVisible(HANDOVER);
  expect(await version(page)).toBe(1);
  await expect(page.locator('[data-test="shared-play"]')).toBeVisible();
});
