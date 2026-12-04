import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-ai', testMatch: '**/*.spec.js', workers: 1, timeout: 30000,
  outputDir: 'test-results-ai',
  use: { baseURL: 'http://127.0.0.1:3180', headless: true, trace: 'retain-on-failure' },
  projects: [{ name: 'chrome', use: { channel: 'chrome' } }, { name: 'edge', use: { channel: 'msedge' } }],
  webServer: {
    command: 'node --import ./e2e-ai/mock-openai.js server.js', url: 'http://127.0.0.1:3180', reuseExistingServer: false,
    env: { HOST: '127.0.0.1', PORT: '3180', VINXA_DATA_DIR: '.test-data/ai',
      OPENAI_API_KEY: 'test-only-never-real', DEEPGRAM_API_KEY: '', VINXA_ACCESS_CODE: '' },
  },
});
