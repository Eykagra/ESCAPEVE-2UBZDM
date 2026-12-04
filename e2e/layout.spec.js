import { test, expect } from '@playwright/test';
test('focused chat suggestions and compact recording dialog fit desktop and mobile', async ({ page }, testInfo) => {
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: true } }));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Ask meetings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What would you like to revisit?' })).toBeVisible();
  await page.getByRole('button', { name: 'Deadlines', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Ask about transcripts' })).toHaveValue('What deadlines did we agree on?');
  await expect(page.getByRole('textbox')).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('chat-desktop.png') });
  for (const [width, height, label] of [[1366, 768, 'desktop'], [390, 844, 'mobile']]) {
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: 'New recording', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Start recording' })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`recording-${label}.png`) });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`chat-${label}.png`) });
  }
});
