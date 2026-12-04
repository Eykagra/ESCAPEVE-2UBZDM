import { test, expect } from '@playwright/test';

test('recording dialog uses combined capture and trained mute detection without selectors', async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: false } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'New recording', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('status')).toContainText('follows Meet automatically');
  await expect(dialog.getByLabel('Audio source')).toHaveCount(0);
  await expect(dialog.getByLabel('Follow Google Meet mute', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Mic detection', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/Companion extension/)).toHaveCount(0);
  await expect(dialog.getByText(/Microphone \+ meeting tab/)).toBeVisible();
});
