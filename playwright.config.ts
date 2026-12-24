import { defineConfig, devices } from '@playwright/test';

/*
 * Browser tests of the built app. Run `npm run build` first, then `npm run test:e2e`.
 * The sites Strudel loads samples from are replaced by stand-ins (e2e/sampleSites.ts).
 */
const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A second try separates a slow machine from a broken app; the report marks such tests as flaky.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'], testIgnore: /phone/ },
    { name: 'phone', use: devices['Pixel 7'], testMatch: /phone/ },
  ],
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
