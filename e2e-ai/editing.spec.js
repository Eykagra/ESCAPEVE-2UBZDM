import { mockMeetingTab } from '../e2e-support/meeting-tab.js';
import { test, expect } from '@playwright/test';

test('accuracy runs before notes; transcript and action edits persist with word playback and read-only sharing', async ({ page, browser }) => {
  const ids = [], order = [];
  page.on('request', request => { if (/\/api\/meetings\/[^/]+\/(refine|notes)$/.test(request.url())) order.push(request.url().split('/').at(-1)); });
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: true } }));
  await page.route('**/api/speech-token', route => route.fulfill({ json: { token: 'test-only' } }));
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext(); await context.resume();
      const oscillator = context.createOscillator(), output = context.createMediaStreamDestination();
      oscillator.connect(output); oscillator.start();
      const track = output.stream.getAudioTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { stop(); oscillator.stop(); void context.close(); };
      return output.stream;
    };
    class SpeechSocket extends EventTarget {
      static OPEN = 1; static CLOSED = 3; readyState = 0; bufferedAmount = 0;
      constructor() {
        super();
        setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 10);
        setTimeout(() => {
          const words = ['I will finish backend tests by Friday.', 'We agreed to launch on Monday.'].map((word, speaker) => ({ word, speaker, start: speaker ? 1 : .2, end: speaker ? 2 : .8 }));
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'Results', channel_index: [0, 2], is_final: true,
            channel: { alternatives: [{ transcript: words.map(word => word.word).join(' '), words }] } }) }));
        }, 700);
      }
      send(value) { if (value === '{"type":"CloseStream"}') this.close(); }
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    }
    window.WebSocket = SpeechSocket;
  });
  try {
    await mockMeetingTab(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'New recording', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Meeting title').fill('Editable backend check');
    await dialog.getByRole('checkbox', { name: /Everyone being recorded/ }).check();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    await expect(page.locator('#live-transcript li')).toHaveCount(2);
    await expect(page.locator('.timer')).toHaveText('00:03', { timeout: 6000 });
    await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect(page.getByText('Audio accuracy pass complete.', { exact: true })).toBeVisible();
    expect(order.slice(0, 2)).toEqual(['refine', 'notes']);
    const saved = (await (await page.request.get('/api/meetings')).json()).find(meeting => meeting.title === 'Editable backend check');
    ids.push(saved.id);
    expect(saved.lines[0].text).toBe('I will finish backend testing by Friday.');
    expect(saved.originalTranscript[0].text).toBe('I will finish backend tests by Friday.');
    expect(saved.lines.map(line => line.speaker)).toEqual(['m0', 'm1']);
    const again = await (await page.request.post(`/api/meetings/${saved.id}/refine`)).json();
    expect(again.accuracy.completedAt).toBe(saved.accuracy.completedAt);
    await page.getByRole('button', { name: /Play word testing at/ }).click();
    await expect.poll(() => page.locator('audio').evaluate(audio => audio.currentTime)).toBeGreaterThan(.2);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('checkbox', { name: 'Finish backend testing', exact: true }).check();
    await page.getByRole('button', { name: 'Edit action item: Finish backend testing', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Task', exact: true }).fill('Ship backend tests');
    await dialog.getByLabel('Owner', { exact: true }).fill('Alex');
    await dialog.getByLabel('Deadline', { exact: true }).fill('2026-12-11');
    await page.screenshot({ path: test.info().outputPath('edit-action-mobile.png'), fullPage: true });
    await dialog.getByRole('button', { name: 'Save action item' }).click();
    await expect(page.getByRole('checkbox', { name: 'Ship backend tests', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Edit transcript block 1', exact: true }).click();
    await dialog.getByLabel('Transcript text').fill('I will finish backend testing by Thursday.');
    await dialog.getByRole('button', { name: 'Save & refresh notes' }).click();
    await expect(page.getByText('Backend testing will finish by Thursday.', { exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Ship backend tests', exact: true })).toBeChecked();
    await expect(page.getByText('Due: 2026-12-11', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: /Editable backend check/ }).click();
    await expect(page.locator('.transcript li').first()).toContainText('Thursday.');
    await expect(page.getByRole('button', { name: /Play word Thursday\. at.*approximate/ })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('edited-transcript-mobile.png'), fullPage: true });
    const current = await (await page.request.get(`/api/meetings/${saved.id}`)).json();
    expect(current.notes.actions).toHaveLength(1);
    expect(current.notes.actions[0]).toMatchObject({ text: 'Ship backend tests', owner: 'Alex', completed: true });
    const stale = await page.request.patch(`/api/meetings/${saved.id}`, { data: { transcriptEdit: { lineIndex: 0, text: 'Stale edit', expectedText: 'old version' } } });
    expect(stale.status()).toBe(409);
    const share = await (await page.request.post(`/api/meetings/${saved.id}/share`)).json();
    const guest = await browser.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto(new URL(share.path, page.url()).href);
    await expect(guestPage.getByRole('button', { name: /Edit transcript block|Edit action item|Play word/ })).toHaveCount(0);
    const shared = await (await guestPage.request.get(new URL('/api/shared/' + share.path.split('/').at(-1), page.url()).href)).json();
    expect(shared.originalTranscript).toBeUndefined(); expect(shared.accuracy).toBeUndefined();
    expect((await guestPage.request.post(new URL(`/api/meetings/${saved.id}/refine`, page.url()).href)).status()).toBe(404);
    await guest.close();
  } finally { for (const id of ids) await page.request.delete('/api/meetings/' + id); }
});

test('a failed accuracy pass keeps the transcript and can be retried without losing the saved audio', async ({ page }) => {
  await page.goto('/');
  const meeting = await (await page.request.post('/api/meetings', { data: { source: 'microphone', title: 'Accuracy failure check', duration: 5,
    lines: [{ speaker: 's0', start: 0, end: 4, text: 'I will finish backend tests by Friday.' }] } })).json();
  try {
    await page.request.put(`/api/meetings/${meeting.id}/audio`, { data: Buffer.from('fail-audio'), headers: { 'Content-Type': 'audio/webm' } });
    expect((await page.request.post(`/api/meetings/${meeting.id}/refine`)).status()).toBe(502);
    await page.request.post(`/api/meetings/${meeting.id}/notes`);
    await page.reload(); await page.getByRole('button', { name: /Accuracy failure check/ }).click();
    await expect(page.locator('.transcript li')).toContainText('I will finish backend tests by Friday.');
    await expect(page.getByRole('button', { name: 'Retry accuracy pass' })).toBeVisible();
    const current = await (await page.request.get(`/api/meetings/${meeting.id}`)).json();
    expect(current.hasAudio).toBe(true); expect(current.accuracy.status).toBe('failed');
  } finally { await page.request.delete('/api/meetings/' + meeting.id); }
});
