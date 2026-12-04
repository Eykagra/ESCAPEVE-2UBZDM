import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function setup(page, { failWorker = false, captureFps = 15 } = {}) {
  await page.route('**/api/config', route => route.fulfill({ json: { speech: true, ai: false } }));
  await page.route('**/api/speech-token', route => route.fulfill({ json: { token: 'test-only' } }));
  if (failWorker) await page.route('**/models/meet-mic-model.js', route => route.abort());
  const images = await Promise.all(['muted', 'unmuted'].map(async state =>
    [state, 'data:image/png;base64,' + (await readFile(new URL(`../test/fixtures/meet-mic/${state}-screen.png`, import.meta.url))).toString('base64')]));
  await page.addInitScript(({ images, captureFps }) => {
    window.visualTest = { state: 'muted', streams: [], micRequests: 0, sockets: 0, workers: 0 };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args); window.visualTest.workers++;
        this.addEventListener('message', event => { window.visualTest.lastDetection = event.data; });
      }
      terminate() { window.visualTest.workers--; super.terminate(); }
    };
    const pictures = {};
    const loaded = Promise.all(images.map(([state, src]) => new Promise(resolve => {
      const image = new Image(); image.onload = () => { pictures[state] = image; resolve(); }; image.src = src;
    })));
    const sound = async () => {
      const context = new AudioContext(); await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain(); gain.gain.value = .04;
      const output = context.createMediaStreamDestination();
      oscillator.connect(gain); gain.connect(output); oscillator.start();
      const track = output.stream.getAudioTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { stop(); oscillator.stop(); void context.close(); };
      return output.stream;
    };
    navigator.mediaDevices.getUserMedia = async () => {
      window.visualTest.micRequests++;
      const stream = await sound(); window.visualTest.streams.push(stream); return stream;
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      await loaded;
      const canvas = document.createElement('canvas'); canvas.width = 1526; canvas.height = 677;
      window.visualTest.canvas = canvas;
      const draw = () => {
        const context = canvas.getContext('2d');
        const state = window.visualTest.state;
        context.drawImage(pictures[state === 'muted' ? 'muted' : 'unmuted'], 0, 0, canvas.width, canvas.height);
        context.fillStyle = '#121212';
        if (state === 'hidden') context.fillRect(0, canvas.height * .89, canvas.width, canvas.height * .11);
        if (state === 'camera-only') context.fillRect(canvas.width * .32, canvas.height * .9, canvas.width * .045, canvas.height * .1);
        // Simulate other moving tiles even while the toolbar itself is static.
        context.fillStyle = `rgb(${Date.now() % 200},40,40)`; context.fillRect(400, 80, 2, 2);
      };
      draw();
      const timer = setInterval(draw, 60); window.visualTest.freeze = () => clearInterval(timer);
      const video = canvas.captureStream(captureFps).getVideoTracks()[0];
      video.getSettings = () => ({ displaySurface: 'browser' });
      const stop = video.stop.bind(video); video.stop = () => { clearInterval(timer); stop(); };
      const stream = new MediaStream([video, ...(await sound()).getAudioTracks()]);
      window.visualTest.streams.push(stream);
      return stream;
    };
    class SpeechSocket extends EventTarget {
      static OPEN = 1; static CLOSED = 3; readyState = 0; bufferedAmount = 0;
      constructor() { super(); window.visualTest.sockets++; setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 20); }
      send(data) { if (data === '{"type":"CloseStream"}') this.close(); }
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    }
    window.WebSocket = SpeechSocket;
  }, { images, captureFps });
  await page.goto('/');
  await page.getByRole('button', { name: 'New recording', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Meeting title').fill('Automatic mic verification');
  await dialog.getByLabel('Follow Google Meet mute', { exact: true }).check();
  await expect(dialog.getByRole('status')).toContainText('detected automatically');
  await dialog.getByRole('checkbox', { name: /Everyone being recorded/ }).check();
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.getByRole('button', { name: 'Stop recording', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function finish(page) {
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Summary', exact: true })).toBeVisible();
  const meetings = await (await page.request.get('/api/meetings')).json();
  for (const meeting of meetings.filter(item => item.title === 'Automatic mic verification')) await page.request.delete('/api/meetings/' + meeting.id);
  expect(await page.evaluate(() => window.visualTest.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  expect(await page.evaluate(() => window.visualTest.workers)).toBe(0);
  expect(await page.locator('.visual-mic-source').count()).toBe(0);
}

test('trained model automatically detects provided Meet screenshots with no calibration and reacquires after resizing', async ({ page }, testInfo) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await setup(page);
  const micEnabled = () => page.evaluate(() => window.visualTest.streams[1]?.getAudioTracks()[0].enabled);
  await expect(page.getByText('Meet mic muted', { exact: true })).toBeVisible();
  await expect.poll(micEnabled).toBe(false);
  await expect(page.getByRole('region', { name: 'Speaker naming status' })).toContainText('generic speaker labels');
  await page.evaluate(() => { window.visualTest.state = 'unmuted'; });
  await expect(page.getByText('Meet mic on', { exact: true })).toBeVisible();
  await expect.poll(micEnabled).toBe(true);
  await page.evaluate(() => { window.visualTest.state = 'muted'; });
  await expect.poll(micEnabled).toBe(false);
  await page.evaluate(() => { window.visualTest.state = 'camera-only'; });
  await expect(page.getByText('Meet status unavailable · Vinxa mic paused', { exact: true })).toBeVisible();
  await expect.poll(micEnabled).toBe(false);
  await page.evaluate(() => { window.visualTest.state = 'unmuted'; });
  await expect.poll(micEnabled).toBe(true);
  await page.evaluate(() => { window.visualTest.state = 'hidden'; });
  await expect.poll(micEnabled).toBe(false);
  await page.evaluate(() => { window.visualTest.state = 'unmuted'; });
  await expect.poll(micEnabled).toBe(true);
  const beforeResize = await page.evaluate(() => {
    const before = window.visualTest.lastDetection.id;
    window.visualTest.canvas.width = 1140; window.visualTest.canvas.height = 506;
    return before;
  });
  await expect.poll(() => page.evaluate(() => window.visualTest.lastDetection.id)).toBeGreaterThan(beforeResize + 2);
  await expect(page.getByText('Meet mic on', { exact: true })).toBeVisible();
  await expect.poll(micEnabled).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('automatic-mic-detection.png'), fullPage: true });
  await page.evaluate(() => window.visualTest.freeze());
  await expect.poll(micEnabled).toBe(false);
  await expect(page.getByText(/Shared-tab frames stopped arriving/)).toBeVisible();
  await finish(page);
  expect(errors).toEqual([]);
});

test('model load failure keeps mic paused, tab capture running, and recording stoppable', async ({ page }) => {
  await setup(page, { failWorker: true });
  await expect(page.getByText(/Mic detection model could not run/)).toBeVisible();
  expect(await page.evaluate(() => window.visualTest.streams[1].getAudioTracks()[0].enabled)).toBe(false);
  expect(await page.evaluate(() => window.visualTest.streams[0].getAudioTracks()[0].readyState)).toBe('live');
  await finish(page);
});

test('one-frame-per-second capture can authorize mic and still expires when frames stop', async ({ page }) => {
  await setup(page, { captureFps: 1 });
  await expect(page.getByText('Meet mic muted', { exact: true })).toBeVisible();
  await page.evaluate(() => { window.visualTest.state = 'unmuted'; });
  await expect(page.getByText('Meet mic on', { exact: true })).toBeVisible();
  const first = await page.evaluate(() => window.visualTest.lastDetection.id);
  await expect.poll(() => page.evaluate(() => window.visualTest.lastDetection.id)).toBeGreaterThan(first + 1);
  expect(await page.evaluate(() => window.visualTest.streams[1].getAudioTracks()[0].enabled)).toBe(true);
  await page.evaluate(() => window.visualTest.freeze());
  await expect.poll(() => page.evaluate(() => window.visualTest.streams[1].getAudioTracks()[0].enabled)).toBe(false);
  await finish(page);
});
