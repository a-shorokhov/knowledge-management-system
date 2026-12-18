import { defineConfig, devices } from '@playwright/test';

/** Browser origin; the E2E stack allows exactly this origin via CORS_ORIGINS. */
const APP_ORIGIN = 'http://127.0.0.1:15173';
/** Host-published API port of the disposable E2E Compose project. */
const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:18000';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: APP_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // The disposable CI/E2E Chromium runs inside the Nix FHS sandbox on a
    // constrained GitHub runner. Its user-namespace sandbox and 64 MiB /dev/shm
    // make headless Chromium exit on first navigation; these test-only flags
    // keep the browser process alive (no production artifact is affected).
    launchOptions: {
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 15173 --strictPort',
    url: APP_ORIGIN,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_API_URL: API_URL,
    },
  },
});
