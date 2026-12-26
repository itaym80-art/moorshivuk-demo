import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests: a real browser against the real API and Postgres.
 * `scripts.e2e_server` resets the e2e database, seeds test data and serves the API plus the
 * built frontend (`dist`) on one origin, like production. Run with `npm run e2e`.
 */
const PORT = 8001

export default defineConfig({
  testDir: './e2e',
  // The tests share one seeded database and change it, so they run one at a time
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Technicians in the field. Flows that change data run once, on the device they belong to.
    { name: 'phone', testIgnore: /office\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    // The office
    { name: 'desktop', testIgnore: /field\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
  ],
  webServer: {
    command: `uv run python -m scripts.e2e_server --port ${PORT}`,
    cwd: '../backend',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false, // always start from a freshly seeded database
    timeout: 120_000,
    stdout: 'pipe',
  },
})
