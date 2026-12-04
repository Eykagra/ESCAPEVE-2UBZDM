import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { watchMeetMic } from '../public/meet-mic.js';

const path = name => new URL('../' + name, import.meta.url);

test('Meet requires a call and a single unambiguous microphone control', async () => {
  const source = await readFile(path('meet-extension/meet-state.js'), 'utf8');
  const read = vm.runInNewContext(source + '\nreadMeetState');
  const control = (label, attributes = {}) => ({
    getAttribute: name => ({ 'aria-label': label, ...attributes })[name] ?? null,
  });
  const leave = control('Leave call');
  const muted = control('Turn on microphone (Ctrl + D)', { 'data-is-muted': 'true' });
  const unmuted = control('Turn off microphone (Ctrl + D)', { 'data-is-muted': 'false' });
  const camera = control('Turn off camera (Ctrl + E)', { 'data-is-muted': 'false' });
  assert.equal(read([muted, camera, leave]), 'muted');
  assert.equal(read([unmuted, camera, leave]), 'unmuted');
  assert.equal(read([unmuted]), 'unknown');
  assert.equal(read([unmuted, muted, leave]), 'unknown');
  assert.equal(read([control('Turn off microphone', { 'data-is-muted': 'true' }), leave]), 'unknown');
  assert.equal(read([control('Turn off microphone', { 'aria-disabled': 'true' }), leave]), 'unknown');
});

test('Meet capture refuses a different tab and silences the mic on a stale or lost signal', async () => {
  const handle = 'vinxa-meet-12345678-1234-1234-1234-123456789abc';
  let capture = { origin: 'https://meet.google.com', handle };
  const track = Object.assign(new EventTarget(), { getCaptureHandle: () => capture });
  const sent = [];
  const page = Object.assign(new EventTarget(), { postMessage: data => sent.push(data) });
  globalThis.window = page;
  globalThis.location = { origin: 'http://127.0.0.1:3000' };
  const states = [];
  assert.throws(() => watchMeetMic({ getCaptureHandle: () => ({ ...capture, origin: 'https://example.com' }) }),
    /could not verify the Meet tab/);
  const watcher = watchMeetMic(track, (...state) => states.push(state));
  const dispatch = data => page.dispatchEvent(Object.assign(new Event('message'), {
    source: page, origin: location.origin, data: { service: 'vinxa-meet-mic', id: sent[0].id, ...data },
  }));
  try {
    dispatch({ type: 'state', state: 'unmuted', observedAt: Date.now() - 5000 });
    assert.deepEqual(states, []);
    const observedAt = Date.now();
    dispatch({ type: 'state', state: 'unmuted', observedAt });
    await watcher.ready;
    assert.equal(states.at(-1)[0], 'unmuted');
    assert.ok(states.at(-1)[1] > Date.now());
    dispatch({ type: 'state', state: 'muted', observedAt });
    assert.deepEqual(states.at(-1), ['muted', 0]);
    capture = null;
    track.dispatchEvent(new Event('capturehandlechange'));
    assert.deepEqual(states.at(-1), ['unknown', 0]);
    dispatch({ type: 'state', state: 'unmuted', observedAt: Date.now() });
    assert.deepEqual(states.at(-1), ['unknown', 0]);
  } finally {
    watcher.close();
    delete globalThis.window;
    delete globalThis.location;
  }
});

test('the audio process drops the mic after the Meet signal expires without affecting remote audio', async () => {
  const source = await readFile(path('public/meeting-audio.js'), 'utf8');
  let now = 1000;
  let Processor;
  vm.runInNewContext(source, {
    sampleRate: 16000, Date: { now: () => now },
    AudioWorkletProcessor: class { port = { postMessage() {} }; },
    registerProcessor: (_, implementation) => { Processor = implementation; },
  });
  const processor = new Processor({ processorOptions: { followMeet: true } });
  const message = data => processor.port.onmessage({ data });
  const output = [new Float32Array(1), new Float32Array(1)];
  const render = () => {
    processor.process([[Float32Array.of(1)], [Float32Array.of(-1)]], [output]);
    return output.map(channel => channel[0]);
  };
  message('start');
  assert.deepEqual(render(), [0, -1]);
  message({ type: 'meet-mic', until: 2500 });
  assert.deepEqual(render(), [1, -1]);
  now = 2500;
  assert.deepEqual(render(), [0, -1]);
  message({ type: 'meet-mic', until: 4000 });
  assert.deepEqual(render(), [1, -1]);
  message({ type: 'meet-mic', until: 0 });
  assert.deepEqual(render(), [0, -1]);
});

test('the extension forwards mute state only for the exact captured Meet tab', async () => {
  const makeEvent = () => {
    let listener;
    return { addListener: fn => { listener = fn; }, fire: data => listener?.(data) };
  };
  const onConnect = makeEvent();
  const source = await readFile(path('meet-extension/relay.js'), 'utf8');
  vm.runInNewContext(source, { URL, chrome: { runtime: { onConnect } } });
  function open(name, url) {
    const port = {
      name, sender: { frameId: 0, url }, inbox: [],
      onMessage: makeEvent(), onDisconnect: makeEvent(),
      postMessage(data) { this.inbox.push(data); },
    };
    onConnect.fire(port);
    return port;
  }
  const recorded = open('meet-source', 'https://meet.google.com/abc-defg-hij');
  const other = open('meet-source', 'https://meet.google.com/klm-nopq-rst');
  const vinxa = open('vinxa-recorder', 'http://127.0.0.1:3000/');
  const handle = 'vinxa-meet-12345678-1234-1234-1234-123456789abc';
  const otherHandle = 'vinxa-meet-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  vinxa.onMessage.fire({ type: 'watch', handle });
  other.onMessage.fire({ type: 'state', handle: otherHandle, state: 'unmuted', observedAt: Date.now() });
  assert.equal(vinxa.inbox.length, 0);
  recorded.onMessage.fire({ type: 'state', handle, state: 'muted', observedAt: Date.now() });
  assert.equal(vinxa.inbox.at(-1).state, 'muted');
  recorded.onDisconnect.fire();
  assert.equal(vinxa.inbox.at(-1).state, 'unknown');
});
