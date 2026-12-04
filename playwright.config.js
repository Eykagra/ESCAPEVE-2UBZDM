import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:3178', headless: true, trace: 'retain-on-failure' },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'edge', use: { channel: 'msedge' } },
  ],
  webServer: {
    command: 'npm run start',
    url: 'http://127.0.0.1:3178',
    reuseExistingServer: false,
    env: { HOST: '127.0.0.1', PORT: '3178', VINXA_DATA_DIR: '.test-data',
      DEEPGRAM_API_KEY: '', OPENAI_API_KEY: '', VINXA_ACCESS_CODE: '' },
  },
});
