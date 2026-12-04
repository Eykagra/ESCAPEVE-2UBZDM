import { mockMeetingTab } from '../e2e-support/meeting-tab.js';
import { test, expect } from '@playwright/test';

test('real browser audio drives the live waveform, saved waveform, timestamp playback, and legacy decoding', async ({ page, browser }, testInfo) => {
  const errors = [];
  const ids = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: false } }));
  await page.route('**/api/speech-token', route => route.fulfill({ json: { token: 'test-only' } }));
  await page.addInitScript(() => {
    // Synthetic sound replaces the microphone; capture, analysis, encoding, saving,
    // decoding and playback all use the browser's real audio implementations.
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const output = context.createMediaStreamDestination();
      oscillator.frequency.value = 220;
      gain.gain.value = .18;
      gain.gain.setValueAtTime(.04, context.currentTime + 1);
      gain.gain.setValueAtTime(.25, context.currentTime + 2);
      oscillator.connect(gain); gain.connect(output); oscillator.start();
      const track = output.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); oscillator.stop(); void context.close(); };
      return output.stream;
    };
    class SpeechSocket extends EventTarget {
      static OPEN = 1;
      static CLOSED = 3;
      readyState = 0;
      bufferedAmount = 0;
      constructor() {
        super();
        setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 20);
        const firstChunk = final => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
          type: 'Results', channel_index: [0, 2], is_final: final, start: final ? .2 : .4, duration: .2,
          channel: { alternatives: [{ transcript: final ? 'Hey guys, I want an update' : 'on backend', words: [
            { word: final ? 'Hey guys, I want an update' : 'on backend', speaker: 0, start: final ? .2 : .4, end: final ? .4 : .7 },
          ] }] },
        }) }));
        setTimeout(() => firstChunk(true), 700);
        setTimeout(() => firstChunk(false), 1100);
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
          type: 'Results', channel_index: [0, 2], is_final: true, start: .2, duration: 1.8,
          channel: { alternatives: [{ transcript: 'on backend progress. Second voice.', words: [
            { word: 'on backend progress.', speaker: 0, start: .4, end: .8 },
            { word: 'Second voice.', speaker: 1, start: 1, end: 2 },
          ] }] },
        }) })), 1500);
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
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Meeting title').fill('Waveform verification');
    await dialog.getByRole('checkbox', { name: /Everyone being recorded/ }).check();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    await expect(page.getByText('Sound detected', { exact: true })).toBeVisible();
    await expect(page.locator('#live-transcript li')).toHaveCount(2);
    await expect(page.locator('#live-transcript li p')).toHaveText(['Hey guys, I want an update on backend progress.', 'Second voice.']);
    await page.screenshot({ path: testInfo.outputPath('live-sound.png'), fullPage: true });
    // Ensure there is audio after the second timestamp for seeking assertions.
    await expect(page.locator('.timer')).toHaveText('00:03', { timeout: 6000 });
    await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Summary', exact: true })).toBeVisible();
    const meetings = await (await page.request.get('/api/meetings')).json();
    const meeting = meetings.find(item => item.title === 'Waveform verification');
    ids.push(meeting.id);
    expect(meeting.waveform.length).toBeGreaterThan(0);
    expect(Math.max(...meeting.waveform)).toBeGreaterThan(.01);
    expect(meeting.lines[0].end).toBe(.8);
    expect(meeting.lines.map(line => line.text)).toEqual(['Hey guys, I want an update on backend progress.', 'Second voice.']);
    const audioPath = `/api/meetings/${meeting.id}/audio`;
    const partial = await page.request.get(audioPath, { headers: { Range: 'bytes=0-15' } });
    expect(partial.status()).toBe(206);
    expect((await partial.body()).length).toBe(16);
    expect((await page.request.get(audioPath, { headers: { Range: 'bytes=999999999-' } })).status()).toBe(416);
    const suffix = await page.request.get(audioPath, { headers: { Range: 'bytes=-10' } });
    expect(suffix.status()).toBe(206);
    expect((await suffix.body()).length).toBe(10);
    await expect(page.getByRole('slider', { name: 'Seek recording' })).toBeVisible();
    await page.getByRole('button', { name: 'Play from 00:01' }).click();
    await expect.poll(() => page.locator('audio').evaluate(el => el.currentTime)).toBeGreaterThanOrEqual(1);
    await expect.poll(() => page.locator('audio').evaluate(el => el.paused)).toBe(false);
    await expect(page.locator('.transcript li.is-playing')).toContainText('Second voice.');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect.poll(() => page.locator('audio').evaluate(el => el.paused)).toBe(true);
    await page.getByLabel('Playback speed').selectOption('1.5');
    expect(await page.locator('audio').evaluate(el => el.playbackRate)).toBe(1.5);
    await page.getByRole('slider', { name: 'Volume', exact: true }).fill('0.5');
    expect(await page.locator('audio').evaluate(el => el.volume)).toBe(.5);
    await page.getByRole('slider', { name: 'Seek recording' }).fill('0.4');
    await expect(page.locator('.transcript li.is-playing')).toContainText('Hey guys, I want an update on backend progress.');
    await page.getByRole('slider', { name: 'Seek recording' }).fill('0.9');
    await expect(page.locator('.transcript li.is-playing')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('audio-replay.png'), fullPage: true });
    const share = await (await page.request.post(`/api/meetings/${meeting.id}/share`)).json();
    const guest = await browser.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto(new URL(share.path, page.url()).href);
    await expect(guestPage.getByRole('heading', { name: 'Waveform verification' })).toBeVisible();
    await expect(guestPage.locator('audio')).toHaveCount(0);
    await expect(guestPage.getByRole('button', { name: /Play from/ })).toHaveCount(0);
    expect((await guestPage.request.get(new URL(audioPath, page.url()).href)).status()).toBe(404);
    await guest.close();
    const legacy = await (await page.request.post('/api/meetings', { data: { source: 'microphone', title: 'Older audio verification', duration: meeting.duration, lines: meeting.lines } })).json();
    ids.push(legacy.id);
    await page.request.put(`/api/meetings/${legacy.id}/audio`, { data: await (await page.request.get(audioPath)).body(), headers: { 'Content-Type': 'audio/webm' } });
    await page.reload();
    await page.getByRole('button', { name: /Older audio verification/ }).click();
    await expect(page.getByRole('img', { name: 'Recording audio waveform' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show audio waveform' })).toHaveCount(0);
    await expect(page.getByRole('slider', { name: 'Seek recording' })).toBeVisible();
    await expect(page.locator('audio')).toBeHidden();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => page.locator('audio').evaluate(el => el.paused)).toBe(false);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('default-waveform.png'), fullPage: true });
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    const legacyAudio = `**/api/meetings/${legacy.id}/audio`;
    await page.route(legacyAudio, route => route.fulfill({ status: 503 }));
    await page.getByRole('button', { name: /Older audio verification/ }).click();
    await expect(page.getByRole('alert')).toContainText('Waveform unavailable');
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    await expect(page.getByRole('slider', { name: 'Seek recording' })).toBeVisible();
    await page.unroute(legacyAudio);
    await page.getByRole('button', { name: 'Retry waveform' }).click();
    await expect(page.getByRole('img', { name: 'Recording audio waveform' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    for (const id of ids) await page.request.delete('/api/meetings/' + id);
  }
});
