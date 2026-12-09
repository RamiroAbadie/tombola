// End-to-end tests through the real UI (see e2e/ and docs/TESTING.md).
// Every test gets its own server (in-memory DB, fake Instagram), so tests are
// independent and can run in parallel. No retries: a flaky test is a bug to fix.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    // Animations are shortened (the app honors prefers-reduced-motion); one test runs them in full.
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
    // Hermetic: any host other than the local test server fails to resolve, even if a request
    // slips past the route interception (for example, a redirect).
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
