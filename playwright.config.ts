import { defineConfig, devices } from '@playwright/test';

/*
 * Browser tests of the built app. Run `npm run build` first, then `npm run test:e2e`.
 * The sites Strudel loads samples from are replaced by stand-ins (e2e/sampleSites.ts).
 */
const PORT = 4173;

const ENGINE_TESTS = /engines|sound|shared-link|later-parts|layout|shaper|offline/;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A second try separates a slow machine from a broken app; the report marks such tests as flaky.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    // Only offline.spec.ts is about the service worker. Elsewhere it would get between the app and the stand-ins.
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'], testIgnore: /phone/ },
    { name: 'phone', use: devices['Pixel 7'], testMatch: /phone/ },
    // The other engines run the tests that depend on the browser, not the ones about the app's own logic.
    // Every browser on an iPhone is WebKit inside. Firefox needs a sound device to play, a virtual one will do.
    { name: 'iphone', use: devices['iPhone 15'], testMatch: /phone|engines|sound|offline/ },
    { name: 'safari', use: devices['Desktop Safari'], testMatch: ENGINE_TESTS },
    { name: 'firefox', use: devices['Desktop Firefox'], testMatch: ENGINE_TESTS },
  ],
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
