import { test, expect } from '@playwright/test';

test('action evidence and persisted completion plus cited chat work within and across owned meetings', async ({ page, browser }, testInfo) => {
  const ids = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const payload = { source: 'combined', personalMic: true, hostName: 'Eykagra', title: 'Pilot planning', duration: 60, names: { r0: 'Priya' }, lines: [
    { speaker: 'host', start: 3, text: 'I will finish' }, { speaker: 'host', start: 4, text: 'testing by Thursday.' },
    { speaker: 'r0', start: 10, text: 'I will invite five teams and send' }, { speaker: 'r0', start: 11, text: 'the onboarding instructions by Friday.' },
    { speaker: 'host', start: 20, text: 'We agreed to launch the pilot on Monday.' },
  ] };
  try {
    const meeting = await (await page.request.post('/api/meetings', { data: payload })).json(); ids.push(meeting.id);
    const other = await (await page.request.post('/api/meetings', { data: { ...payload, title: 'Pricing decision', lines: [
      { speaker: 'host', start: 8, text: 'We agreed on twelve dollars per user per month.' },
    ] } })).json(); ids.push(other.id);
    await page.reload();
    await page.getByRole('button', { name: /Pilot planning.*Microphone/ }).click();
    await page.getByRole('button', { name: 'Generate notes', exact: true }).click();
    await expect(page.getByText('Due: Thursday', { exact: true })).toBeVisible();
    await expect(page.getByText('Due: Friday', { exact: true })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Finish testing', exact: true }).check();
    await expect(page.getByRole('checkbox', { name: 'Finish testing', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Refresh notes', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Finish testing', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'View source · 00:10', exact: true }).click();
    await expect(page.locator('.transcript li.is-cited')).toContainText('I will invite five teams');
    const chat = page.getByRole('region', { name: 'Chat with this transcript' });
    const question = chat.getByRole('textbox', { name: 'Ask about transcripts' });
    await question.fill('Who owns testing');
    await question.press('Shift+Enter');
    await question.pressSequentially('and invitations?');
    await expect(question).toHaveValue('Who owns testing\nand invitations?');
    await expect(chat.getByRole('log')).not.toContainText('You');
    await question.press('Enter');
    await expect(chat).toContainText('Eykagra will finish testing by Thursday');
    await chat.getByRole('button', { name: /Pilot planning · 00:04/ }).click();
    await expect(page.locator('.transcript li.is-cited')).toContainText('testing by Thursday');
    await page.screenshot({ path: testInfo.outputPath('meeting-actions-and-chat.png'), fullPage: true });
    await page.getByRole('navigation').getByRole('button', { name: 'Ask meetings', exact: true }).click();
    const all = page.getByRole('region', { name: 'Chat with all transcripts' });
    await all.getByRole('textbox', { name: 'Ask about transcripts' }).fill('What price did we agree on?');
    await all.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(all).toContainText('twelve dollars per user per month');
    await page.screenshot({ path: testInfo.outputPath('workspace-chat.png'), fullPage: true });
    await all.getByRole('button', { name: /Pricing decision · 00:08/ }).click();
    await expect(page.getByRole('heading', { name: 'Pricing decision', exact: true })).toBeVisible();
    await expect(page.locator('.transcript li.is-cited')).toContainText('twelve dollars');
    await page.getByRole('navigation').getByRole('button', { name: 'Ask meetings', exact: true }).click();
    await all.getByRole('textbox', { name: 'Ask about transcripts' }).fill('What about unicorns?');
    await all.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(all).toContainText('do not mention that');
    await page.route('**/api/chat', route => route.fulfill({ status: 502, json: { error: 'Provider temporarily unavailable. Retry.' } }));
    await all.getByRole('textbox', { name: 'Ask about transcripts' }).fill('Retry question');
    await all.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(all.getByRole('alert')).toContainText('Provider temporarily unavailable');
    await expect(all.getByRole('textbox')).toHaveValue('Retry question');
    await page.unroute('**/api/chat');
    await page.reload();
    await page.getByRole('navigation').getByRole('button', { name: 'Action items', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Finish testing', exact: true })).toBeChecked();
    const foreign = await browser.newContext();
    const guest = await foreign.newPage();
    await guest.goto(new URL('/', page.url()).href);
    const denied = await guest.request.post(new URL('/api/chat', page.url()).href, { data: { question: 'Who owns testing?', meetingId: meeting.id } });
    expect(denied.status()).toBe(404);
    const share = await (await page.request.post(`/api/meetings/${meeting.id}/share`)).json();
    await guest.goto(new URL(share.path, page.url()).href);
    await expect(guest.getByRole('heading', { name: 'Pilot planning', exact: true })).toBeVisible();
    await expect(guest.getByRole('textbox', { name: 'Ask about transcripts' })).toHaveCount(0);
    await expect(guest.getByRole('checkbox')).toHaveCount(0);
    await foreign.close();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('navigation').getByRole('button', { name: 'Ask meetings', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await all.getByRole('textbox', { name: 'Ask about transcripts' }).fill('What price did we agree on?');
    await all.getByRole('button', { name: 'Send', exact: true }).click();
    await all.getByRole('button', { name: /Pricing decision · 00:08/ }).click();
    await page.getByRole('button', { name: 'Delete recording', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'All meetings', exact: true })).toBeVisible();
    await page.getByRole('navigation').getByRole('button', { name: 'Ask meetings', exact: true }).click();
    await expect(page.locator('.chat-message')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { for (const id of ids) await page.request.delete('/api/meetings/' + id); }
});
