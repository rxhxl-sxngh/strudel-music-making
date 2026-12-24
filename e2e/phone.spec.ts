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
      for (const tab of ['quests', 'chords', 'shape', 'jam', 'takes', 'sounds']) {
        const button = page.locator(`#dock [data-tab="${tab}"]`);
        await button.tap();
        await expect(button).toHaveAttribute('aria-selected', 'true');
        expect((await page.locator('#dock-body').boundingBox())!.height).toBeGreaterThan(80);
      }
    });
  });
}

test('the tools are next to the code, and leave room for it when open', async ({ app, page }) => {
  await app.open({ song: Array(30).fill('// a long song').join('\n') });
  const height = page.viewportSize()!.height;
  for (const tab of ['quests', 'sounds', 'shape']) {
    const button = page.locator(`#dock [data-tab="${tab}"]`);
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.tap();
    const [code, tool] = [(await page.locator('#editor').boundingBox())!, (await page.locator('#dock').boundingBox())!];
    expect(Math.min(tool.y, code.y + code.height) - code.y, tab).toBeGreaterThan(height * 0.25);
    expect(tool.height, tab).toBeGreaterThan(height * 0.35);
  }
  await page.locator('#dock-collapse').tap();
  await expect(page.locator('#dock-body')).toBeHidden();
  await page.locator('#test-canvas').scrollIntoViewIfNeeded();
  await expect(page.locator('#guide-tab')).toBeInViewport({ ratio: 1 });
});

test('a quest stays in view next to its code', async ({ app, page }) => {
  await app.open();
  await page.locator('[data-test="hint-quests"]').tap();
  await expect(page.locator('.quest-goal')).toBeInViewport({ ratio: 1 });
  await expect(app.editor.locator('.cm-line').first()).toBeInViewport();
  await page.reload();
  await expect(page.locator('.quest-goal')).toBeInViewport({ ratio: 1 });
});

test('a tap plays the song, without bringing up the keyboard', async ({ app, page }) => {
  await app.open();
  await page.locator('#play').tap();
  await app.isPlaying();
  await app.makesSound();
  await expect(app.editor).not.toBeFocused();
});

test('help with a layer opens under the code, without the keyboard', async ({ app, page }) => {
  await app.open();
  await page.locator('.cc-help').first().tap();
  const box = (await page.locator('.cc-card').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await expect(page.locator('.cc-help').first()).toBeInViewport();
  await expect(app.editor).not.toBeFocused();
});

test('a note about a mistake fits the screen, and its fix can be tapped', async ({ app, page }) => {
  await app.open({ song: '$: s("bdd*4, ~ cp ~ cp, hh*8, ~ ~ ~ rim").gain(.6).lpf(4000).room(.2)' });
  await page.locator('#play').tap();
  const note = page.locator('[data-test="mistake"]');
  const box = (await note.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.locator('[data-test="mistake-fix"]').tap();
  await expect(note).toHaveCount(0);
  expect(await app.code()).toContain('"bd*4');
  expect(await page.evaluate(() => document.activeElement?.closest('#editor'))).toBeNull();
});

test('a finger can drag a sound shape without scrolling the page', async ({ app, page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test move a finger');
  await app.open();
  await app.openTab('shape');
  const knob = page.locator('.shp-knob[data-handle="decay"]');
  await knob.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const box = (await knob.locator('.shp-dot').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const scroll = () => page.locator('.workspace').evaluate((w) => w.scrollTop);
  const before = await scroll();
  const touch = await context.newCDPSession(page);
  const send = (type: string, points: object[]) => touch.send('Input.dispatchTouchEvent' as any, { type, touchPoints: points } as any);
  await send('touchStart', [{ x, y }]);
  for (let i = 1; i <= 8; i++) await send('touchMove', [{ x: x + i * 5, y: y + i * 6 }]);
  await send('touchEnd', []);
  expect(await app.code()).toMatch(/\.decay\(\.\d+\)\.sustain\(\.?\d+\)/);
  expect(await scroll()).toBe(before);
});

test('tapping a text field does not make an iPhone zoom in', async ({ app, page }) => {
  await app.open();
  await (await app.topBarControl('#share')).tap();
  await expect(page.locator('.share-url')).toHaveValue(/#song=/);
  await expect(page.locator('.share-name')).not.toBeFocused(); // the keyboard would cover the panel
  await page.keyboard.press('Escape');
  for (const tab of ['chords', 'shape', 'jam', 'sounds']) {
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

test('the timeline can be laid out and changed with a finger', async ({ app, page }) => {
  await app.open({ song: 'drums: s("bd*4")\nbass: note("c2*4").s("sawtooth")\n' });
  await page.locator('.sm-form').selectOption('beat');
  const cell = page.locator('.sm-lane').first().locator('.sm-block').first();
  const box = (await cell.boundingBox())!;
  expect(box.height).toBeGreaterThan(30);
  expect(box.width).toBeGreaterThan(18);
  await cell.tap();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  expect(await app.code()).toContain('drums: s("bd*4")\n  .mask("<1!36 0!4>")');
});

test('the guide brings the timeline on screen, above the open guide', async ({ app, page }) => {
  await app.open({
    song: 'setcpm(30)\ndrums: s("bd*4")\nbass: note("<c2 g1>*4").s("sawtooth")\nchords: chord("<Cm Ab>").voicing().s("triangle")\nmelody: n("<0 2 4>*4").scale("C4:minor").s("square")\n',
  });
  await app.openTab('quests');
  await page.locator('#dock [data-action="timeline"]').tap();
  const form = (await page.locator('.sm-form').boundingBox())!;
  const dock = (await page.locator('#dock').boundingBox())!;
  expect(form.y).toBeGreaterThan(0);
  expect(form.y + form.height).toBeLessThan(dock.y);
});

test('the rhythm x-ray takes no room until there is a pattern to show', async ({ app, page }) => {
  await app.open();
  await expect(page.locator('#xray')).toBeHidden();
  await app.editor.getByText('c3 e3 g3 b3').tap();
  await expect(page.locator('#xray .xray-tree')).toBeVisible();
});
