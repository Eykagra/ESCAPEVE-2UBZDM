import { test, expect } from '@playwright/test';

test('saved meetings preserve notes, edits, read-only sharing, export and deletion', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Meeting workspace' })).toBeVisible();
  await expect(page.locator('.hero, #signal-art')).toHaveCount(0);
  await page.getByRole('button', { name: 'New recording', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Audio source')).toHaveValue('combined');
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('en-IN');
  await expect(dialog.getByLabel(/Follow Google Meet/)).not.toBeChecked();
  await dialog.getByLabel('Audio source').selectOption('tab');
  await expect(dialog.getByLabel('Audio source')).toHaveValue('tab');
  await expect(dialog.getByLabel(/Follow Google Meet/)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const saved = await (await page.request.post('/api/meetings', { data: {
    title: 'Notes verification', source: 'microphone', duration: 30,
    lines: [{ speaker: 's0', start: 0, text: 'We decided to finish testing this week.' },
      { speaker: 's1', start: 10, text: 'I will send the report by Friday.' },
      { speaker: 's0', start: 20, text: 'Agreed. We will review it together.' }],
  } })).json();
  await page.request.post(`/api/meetings/${saved.id}/notes`);
  await page.reload();
  await page.getByRole('button', { name: /Notes verification/ }).click();
  await expect(page.getByRole('heading', { name: 'Summary', exact: true })).toBeVisible();
  await expect(page.getByText('Transcript highlights', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Decisions', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Action items', exact: true })).toBeVisible();
  await expect(page.locator('.transcript li')).toHaveCount(3);

  await page.getByRole('button', { name: 'Edit title', exact: true }).click();
  await dialog.getByLabel('Meeting title').fill('React migration verification');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'React migration verification' })).toBeVisible();
  await page.getByRole('button', { name: 'Rename speakers' }).click();
  await dialog.getByLabel('Speaker 1').fill('Priya');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.transcript strong').first()).toHaveText('Priya');

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await dialog.getByRole('button', { name: 'Create read-only link' }).click();
  const shareUrl = await dialog.getByLabel('Read-only link').inputValue();
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await guest.goto(shareUrl);
  await expect(guest.getByRole('heading', { name: 'React migration verification' })).toBeVisible();
  await expect(guest.getByText('Read-only notes', { exact: true })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Edit title' })).toHaveCount(0);
  await expect(guest.locator('audio')).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Revoke link' }).click();
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Link unavailable' })).toBeVisible();
  await guestContext.close();

  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown', exact: true }).click();
  expect((await downloadReady).suggestedFilename()).toBe('React migration verification.md');
  await page.getByRole('button', { name: 'Delete recording' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByRole('heading', { name: 'All meetings', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search meeting notes' }).fill('React migration verification');
  await expect(page.getByText('No meetings found.', { exact: true })).toBeVisible();
  await expect(page.getByText('Meeting deleted.', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('empty workspace shows no demo content; saved data drives search, filters, tasks and mobile views', async ({ page }, testInfo) => {
  const ids = [];
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Meeting workspace' })).toBeVisible();
  await expect(page.locator('.stat strong')).toHaveText(['0', '0 sec', '0']);
  await expect(page.getByRole('heading', { name: 'No meetings yet.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try a practice replay' })).toHaveCount(0);
  await expect(page.getByText(/Sprint planning|Design review|Project kickoff/)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('dashboard-desktop.png'), fullPage: true });
  await page.getByRole('navigation').getByRole('button', { name: 'All meetings' }).click();
  await expect(page.getByRole('heading', { name: 'No meetings yet.' })).toBeVisible();
  await expect(page.getByLabel('Audio source').getByRole('option', { name: 'Practice replay' })).toHaveCount(0);
  await expect((await page.request.get('/examples.js')).status()).toBe(404);
  const rejected = await page.request.post('/api/meetings', { data: { source: 'practice', lines: [] } });
  expect(rejected.status()).toBe(400);
  try {
  for (const [title, source, text] of [
    ['Planning check', 'tab', 'We decided to move analytics to next week. I will share the updated board by Friday.'],
    ['Design check', 'tab', 'We agreed on the shorter onboarding flow.'],
    ['Interview check', 'microphone', 'We agreed to interview five people.'],
  ]) {
    const meeting = await (await page.request.post('/api/meetings', { data: { title, source, duration: 60,
      lines: [{ speaker: 's0', start: 5, text }] } })).json();
    ids.push(meeting.id);
    await page.request.post(`/api/meetings/${meeting.id}/notes`);
  }
  await page.reload();
  await expect(page.locator('.stat strong')).toHaveText(['3', '3 min', '1']);
  const recent = await page.getByRole('heading', { name: 'Recent meetings', exact: true }).boundingBox();
  expect(recent.y).toBeLessThan(300);
  await expect(page.locator('.recent-meetings .meeting-row').first()).toBeInViewport();
  await expect(page.locator('.follow-up-panel .action-row').first()).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('compact-dashboard-populated.png'), fullPage: true });
  await page.getByRole('navigation').getByRole('button', { name: 'All meetings' }).click();
  const meetings = page.getByRole('region', { name: 'Saved meetings' });
  await expect(meetings.locator('.meeting-card')).toHaveCount(3);
  await page.getByLabel('Sort meetings').selectOption('title');
  await expect(meetings.locator('.meeting-info strong').first()).toHaveText('Design check');
  await page.getByLabel('Audio source', { exact: true }).selectOption('microphone');
  await expect(meetings.locator('.meeting-card')).toHaveCount(1);
  await expect(meetings).toContainText('Interview check');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(meetings.locator('.meeting-card')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath('meetings-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('meetings-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('navigation').getByRole('button', { name: 'Action items' }).click();
  await page.getByRole('checkbox', { name: /share the updated board/ }).check();
  await page.reload();
  await page.getByRole('navigation').getByRole('button', { name: 'Action items' }).click();
  await expect(page.locator('.action-row.done')).toHaveCount(1);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('searchbox').fill('analytics');
  await page.getByRole('dialog').getByRole('button', { name: /Planning check/ }).click();
  await expect(page.getByRole('heading', { name: 'Planning check', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit title' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('meeting-detail-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const summaryPosition = await page.getByRole('heading', { name: 'Summary', exact: true }).boundingBox();
  const transcriptPosition = await page.getByRole('heading', { name: 'Transcript', exact: true }).boundingBox();
  expect(summaryPosition.y).toBeLessThan(transcriptPosition.y);
  await page.screenshot({ path: testInfo.outputPath('meeting-detail-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'New recording', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('dashboard-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { for (const id of ids) await page.request.delete('/api/meetings/' + id); }
});
