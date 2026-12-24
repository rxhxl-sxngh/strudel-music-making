import { expect, test } from './app';

/* Screen widths from a small Android phone to a big one. */
for (const width of [360, 390, 412]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 780 } });

    test('Play and Stop are on screen, and the page does not scroll sideways', async ({ app, page }) => {
      await app.open();
      for (const id of ['#play', '#stop']) await expect(page.locator(id)).toBeInViewport({ ratio: 1 });
      // Compared with the real screen: phones report a wider window when something sticks out.
      const content = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
      expect(content).toBeLessThanOrEqual(width);
    });

    test('there is room for the code and the visuals', async ({ app, page }) => {
      await app.open();
      for (const id of ['#editor', '#test-canvas']) {
        await page.locator(id).scrollIntoViewIfNeeded();
        const box = (await page.locator(id).boundingBox())!;
        expect(box.width).toBeGreaterThan(width * 0.8);
        expect(box.height).toBeGreaterThan(100);
      }
    });

    test('every control and panel can be reached with a finger', async ({ app, page }) => {
      await app.open();
      for (const id of ['#new-song', '#stage-mode', '#record', '#share']) await (await app.topBarControl(id)).tap({ trial: true });
      for (const tab of ['quests', 'arrange', 'jam', 'takes', 'sounds']) {
        const button = page.locator(`#dock [data-tab="${tab}"]`);
        await button.tap();
        await expect(button).toHaveAttribute('aria-selected', 'true');
        expect((await page.locator('#dock-body').boundingBox())!.height).toBeGreaterThan(80);
      }
    });
  });
}

test('a tap plays the song, without bringing up the keyboard', async ({ app, page }) => {
  await app.open();
  await page.locator('#play').tap();
  await app.isPlaying();
  await app.makesSound();
  await expect(app.editor).not.toBeFocused();
});

test('tapping a text field does not make an iPhone zoom in', async ({ app, page }) => {
  await app.open();
  await (await app.topBarControl('#share')).tap();
  await expect(page.locator('.share-url')).toHaveValue(/#song=/);
  await expect(page.locator('.share-name')).not.toBeFocused(); // the keyboard would cover the panel
  await page.keyboard.press('Escape');
  for (const tab of ['chords', 'jam', 'sounds', 'arrange']) {
    await app.openTab(tab);
    // Safari zooms in on a focused field whose text is smaller than 16px.
    const small = () =>
      page.locator('input:not([type=range]):not([type=checkbox]), select, textarea, .cm-content').evaluateAll((all) => all.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.outerHTML.slice(0, 80)));
    await expect.poll(small, tab).toEqual([]);
  }
});

test('a finger can drag a number', async ({ app, page }) => {
  await app.open({ song: '$: s("bd*4").hpf(800)' });
  // Playwright can only tap, so send what a finger sends. Safari has no constructor for touches.
  const held = await page.evaluate(() => {
    const node = [...document.querySelectorAll('.scrub-num')].find((e) => e.textContent === '800')!;
    const target = node.firstElementChild ?? node;
    const { left, top } = target.getBoundingClientRect();
    const send = (type: string, x: number) => {
      const touches = [{ identifier: 1, target, clientX: x, clientY: top + 5 }];
      const e = new Event(type, { bubbles: true, cancelable: true });
      const none = type === 'touchend' ? [] : touches;
      for (const [name, value] of Object.entries({ touches: none, targetTouches: none, changedTouches: touches })) Object.defineProperty(e, name, { value });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    send('touchstart', left + 5);
    const moves = [1, 2, 3, 4, 5, 6].map((i) => send('touchmove', left + 5 + i * 8));
    send('touchend', left + 53);
    return moves;
  });
  expect(held).toEqual(Array(6).fill(true)); // the page must not scroll along
  await expect.poll(() => app.code()).toMatch(/hpf\((?!800\))\d+\)/);
});
