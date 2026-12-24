import { test as base, expect, type Page } from '@playwright/test';
import { fakeSampleSites, type SiteMode } from './sampleSites';

/*
 * The app as the tests see it. Everything that knows how the page is built is
 * in this file, and it goes by ids and data-test marks, never by wording.
 */

export const OWN_SONG = `// my own song
$: note("c3 e3 g3 b3").s("sawtooth").gain(.8)
`;

export class App {
  constructor(readonly page: Page) {}

  /** Open the app. `song` is what the visitor had in the editor last time; null is a first visit. */
  async open({ song = OWN_SONG as string | null, path = '' } = {}) {
    // Only on the first load, so a reload sees what the app itself saved.
    await this.page.addInitScript((code) => {
      if (sessionStorage.getItem('test:seeded')) return;
      sessionStorage.setItem('test:seeded', '1');
      if (code !== null) localStorage.setItem('smm:code', code);
    }, song);
    // Not "load": Safari counts the sample lists as part of the page, and some tests never answer those.
    await this.page.goto(`./${path}`, { waitUntil: 'domcontentloaded' });
    await expect(this.editor).toBeVisible();
  }

  get editor() {
    return this.page.locator('#editor .cm-content');
  }

  code(): Promise<string> {
    return this.page.evaluate(() => (window as any).strudelEditor.code);
  }

  /** A shortcut with Ctrl, or Cmd where the editor goes by Apple's keys, as it does on an iPhone. */
  async shortcut(key: string) {
    const apple = await this.page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /iPhone|iPad/.test(navigator.userAgent));
    await this.page.keyboard.press(`${apple ? 'Meta' : 'Control'}+${key}`);
  }

  /** Change the code the way typing does, including the save that follows a key press. */
  async type(code: string) {
    await this.editor.click();
    await this.shortcut('a');
    await this.page.keyboard.insertText(code);
    await this.page.keyboard.press('End');
    await expect.poll(() => this.page.evaluate(() => localStorage.getItem('smm:code'))).toBe(code);
  }

  async play() {
    await this.page.locator('#play').click();
    await this.isPlaying();
  }

  async isPlaying(playing = true) {
    await expect.poll(() => this.page.evaluate(() => (window as any).strudelEditor.repl.scheduler.started), { timeout: 15_000 }).toBe(playing);
  }

  /** The loudest sample sent to the speakers over a stretch of time, 0 to 1 and up. */
  loudness(ms = 1000): Promise<number> {
    return this.page.evaluate(
      (ms) =>
        new Promise<number>((resolve) => {
          const until = performance.now() + ms;
          let peak = 0;
          const look = () => {
            for (const meter of (window as any).testMeters as AnalyserNode[]) {
              const wave = new Float32Array(meter.fftSize);
              meter.getFloatTimeDomainData(wave);
              for (const x of wave) peak = Math.max(peak, Math.abs(x));
            }
            if (performance.now() < until) setTimeout(look, 40);
            else resolve(peak);
          };
          look();
        }),
      ms,
    );
  }

  async makesSound() {
    await expect.poll(() => this.loudness(500), { timeout: 15_000 }).toBeGreaterThan(0.02);
  }

  /** Stays quiet. Notes that were already sounding may ring out first. */
  async isSilent() {
    await expect.poll(() => this.loudness(200), { timeout: 3000 }).toBeLessThan(0.001);
    expect(await this.loudness(1200)).toBeLessThan(0.001);
  }

  /** A control in the top bar. On a phone some of them may sit in a menu behind "#more". */
  async topBarControl(id: string) {
    const control = this.page.locator(id);
    const more = this.page.locator('#more');
    if (!(await control.isVisible()) && (await more.isVisible())) await more.tap();
    return control;
  }

  /** Open a tool under the visuals. Clicking the one that is open would close it. */
  async openTab(name: string) {
    const tab = this.page.locator(`#dock [data-tab="${name}"]`);
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  }
}

/** Listen in on whatever the page connects to the speakers. */
function meterSpeakers() {
  const meters: AnalyserNode[] = ((window as any).testMeters = []);
  const connect = AudioNode.prototype.connect as (...args: any[]) => any;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: any[]) {
    if (args[0] instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      const meter = new AnalyserNode(this.context, { fftSize: 4096 });
      connect.call(this, meter);
      meters.push(meter);
    }
    return connect.apply(this, args);
  } as any;
}

export const test = base.extend<{ sites: SiteMode; app: App }>({
  /** What the sample sites do: answer, refuse, or never answer. */
  sites: ['up', { option: true }],
  app: async ({ page, context, sites }, use) => {
    await fakeSampleSites(context, sites);
    await page.addInitScript(meterSpeakers);
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      // Safari reports every download that fails here, also when the app catches it.
      if (!/^(FetchEvent\.respondWith received an error|Fetch API cannot load)/.test(String(e))) errors.push(String(e));
    });
    await use(new App(page));
    expect(errors, 'errors nothing in the app caught').toEqual([]);
  },
});

export { expect };
