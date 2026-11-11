import { defineConfig, devices } from '@playwright/test';

/** Runs only against docker-compose.playback-e2e.yml; it never starts Vite. */
export default defineConfig({
  testDir: './e2e-real',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  reporter: 'list',
  outputDir: 'test-results/real-playback',
  use: {
    baseURL: process.env.KINOLIKE_REAL_BROWSER_URL || 'http://localhost:53001',
    trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'retain-on-failure',
  },
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      // `app` is an isolated Docker service name, not a public HTTPS host.
      // Disable Chromium's HTTPS-first upgrade for this test-only origin.
      launchOptions: {
        args: ['--disable-features=HttpsFirstMode,HttpsFirstModeIncognito,HttpsFirstBalancedModeAutoEnable'],
      },
    },
  }],
});
