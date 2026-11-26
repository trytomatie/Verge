// Browser tests (npm run e2e): a throwaway Verge server (test config, own saves, fresh seed) driven
// through the installed Chrome. Screenshots of failures land in test-results/.
import { defineConfig } from '@playwright/test';

export const E2E_PORT = 18290;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  workers: 1, // one shared table
  // locale en-US: the client picks its language from the browser, and the tests look for English labels
  use: { baseURL: `http://localhost:${E2E_PORT}`, channel: 'chrome', locale: 'en-US', viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' },
  webServer: {
    command: `node server/main.ts --dev --config tests/e2e/test-config.json --saves tests/e2e/.saves --fresh --custom-campaigns tests/e2e/.custom --port ${E2E_PORT}`,
    env: { VERGE_NO_TWITCH: '1', VERGE_REVIEWS_DIR: 'tests/e2e/.reviews', VERGE_NO_AI_CLI: '1' }, // reviews (F9) land in the test folder // tests never connect to Twitch (the Stream tab's test chat stands in) // the app-run AI DM never starts a real AI tool (only a fake 'custom' one)
    url: `http://localhost:${E2E_PORT}/api/session`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
