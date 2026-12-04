import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// Keep this suite's server, database and traces separate from other local checks.
export default defineConfig({
  ...base,
  testMatch: ['visual-mic.spec.js', 'meet-status.spec.js'],
  outputDir: 'test-results-visual-mic',
  use: { ...base.use, baseURL: 'http://127.0.0.1:3182' },
  webServer: {
    ...base.webServer,
    url: 'http://127.0.0.1:3182',
    env: { ...base.webServer.env, PORT: '3182', VINXA_DATA_DIR: '.test-data-visual-mic' },
  },
});
