import { test, expect } from '@playwright/test';

test('Meet participant status reports identity, lost signals and attribution without exposing diagnostics in shared notes', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: false } }));
  await page.route('**/api/speech-token', route => route.fulfill({ json: { token: 'test-only' } }));
  await page.addInitScript(() => {
    window.meetTestMode = 'speaking';
    const handle = 'vinxa-meet-12345678-1234-1234-1234-123456789abc';
    const sound = async () => {
      const context = new AudioContext(); await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain(); gain.gain.value = .05;
      const output = context.createMediaStreamDestination();
      oscillator.connect(gain); gain.connect(output); oscillator.start();
      const track = output.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); oscillator.stop(); void context.close(); };
      return output.stream;
    };
    navigator.mediaDevices.getUserMedia = sound;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2;
      canvas.getContext('2d').fillRect(0, 0, 2, 2);
      const video = canvas.captureStream(1).getVideoTracks()[0];
      video.getSettings = () => ({ displaySurface: 'browser' });
      video.getCaptureHandle = () => ({ origin: 'https://meet.google.com', handle });
      return new MediaStream([video, ...(await sound()).getAudioTracks()]);
    };
    window.addEventListener('message', event => {
      if (event.data?.service !== 'vinxa-meet-mic' || event.data.type !== 'watch') return;
      const id = event.data.id;
      const send = () => {
        const mode = window.meetTestMode;
        if (mode === 'lost') return;
        const participants = [
          { id: 'local-123', name: 'Eykagra', self: mode !== 'missing_self', speaking: false },
          { id: 'remote-456', name: 'Guest', self: false, speaking: mode !== 'silent' },
        ];
        if (mode === 'overlap') participants.push({ id: 'other-789', name: 'Other', self: false, speaking: true });
        window.postMessage({ service: 'vinxa-meet-mic', type: 'state', id, state: 'unmuted', observedAt: Date.now(), participants }, location.origin);
      };
      send(); const timer = setInterval(send, 200);
      window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
    });
    class SpeechSocket extends EventTarget {
      static OPEN = 1; static CLOSED = 3; readyState = 0; bufferedAmount = 0;
      constructor() {
        super();
        setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 20);
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
          type: 'Results', is_final: true, channel_index: [1, 2], start: .3, duration: 1.3,
          channel: { alternatives: [{ transcript: 'I will send the invitations.', words: [
            { word: 'I will send the invitations.', start: .3, end: 1.6, speaker: 0 },
          ] }] },
        }) })), 2000);
      }
      send(data) { if (data === '{"type":"CloseStream"}') this.close(); }
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    }
    window.WebSocket = SpeechSocket;
  });
  let id;
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'New recording', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('status')).toContainText('Automatic Meet names are off');
    await dialog.getByLabel(/Follow Google Meet/).check();
    await dialog.getByLabel('Mic detection', { exact: true }).selectOption('extension');
    await expect(dialog.getByRole('status')).toContainText('checked after you select');
    await dialog.getByLabel('Meeting title').fill('Meet diagnostic verification');
    await dialog.getByRole('checkbox', { name: /Everyone being recorded/ }).check();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    const status = page.getByRole('region', { name: 'Speaker naming status' });
    await expect(status.getByText('Meet connected', { exact: true })).toBeVisible();
    await expect(status.getByText('Participant ID: remote-456', { exact: true })).toBeVisible();
    await expect(status).toContainText('1 remote segments named');
    await expect(page.locator('#live-transcript strong')).toHaveText('Guest');
    await page.evaluate(() => { window.meetTestMode = 'silent'; });
    await expect(status).toContainText('Waiting for a remote speaking indicator');
    await page.evaluate(() => { window.meetTestMode = 'overlap'; });
    await expect(status).toContainText('Multiple remote participants');
    await page.evaluate(() => { window.meetTestMode = 'missing_self'; });
    await expect(status).toContainText('your own Meet tile could not be identified');
    await page.evaluate(() => { window.meetTestMode = 'lost'; });
    await expect(status.getByText('Meet not connected', { exact: true })).toBeVisible();
    await expect(status).toContainText('lost or expired');
    await page.screenshot({ path: testInfo.outputPath('meet-signal-lost.png'), fullPage: true });
    await page.evaluate(() => { window.meetTestMode = 'speaking'; });
    await expect(status.getByText('Meet connected', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('meet-participants.png'), fullPage: true });
    await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Summary', exact: true })).toBeVisible();
    const meetings = await (await page.request.get('/api/meetings')).json();
    const meeting = meetings.find(item => item.title === 'Meet diagnostic verification'); id = meeting.id;
    expect(meeting.speakerDiagnostics.enabled).toBe(true);
    expect(meeting.speakerDiagnostics.attributedSegments).toBe(1);
    expect(meeting.speakerDiagnostics.participantsSeen.some(person => person.id === 'remote-456')).toBe(true);
    expect(meeting.identities.p0.participantId).toBe('remote-456');
    await expect(status).toContainText('Matched to a participant: 1');
    const share = await (await page.request.post(`/api/meetings/${id}/share`)).json();
    const shared = await (await page.request.get(share.path.replace('/share/', '/api/shared/'))).json();
    expect(shared.speakerDiagnostics).toBeUndefined();
    expect(errors).toEqual([]);
  } finally { if (id) await page.request.delete('/api/meetings/' + id); }
});
