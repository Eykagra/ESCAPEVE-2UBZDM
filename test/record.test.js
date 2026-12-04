import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { startRecording } from '../public/record.js';
import { normalizeSpeaker, ownerName, speakerName } from '../public/speakers.js';

test('the audio worklet sends mic and tab as separate interleaved PCM channels', async () => {
  const messages = [];
  const port = { postMessage: message => messages.push(message) };
  let Processor;
  const source = await readFile(new URL('../public/meeting-audio.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    sampleRate: 16000,
    AudioWorkletProcessor: class { port = port; },
    registerProcessor: (_, implementation) => { Processor = implementation; },
  });
  const processor = new Processor();
  const micOut = new Float32Array(2);
  const tabOut = new Float32Array(2);
  processor.port.onmessage({ data: 'start' });
  processor.process([[Float32Array.of(1, -1)], [Float32Array.of(-.5, .5)]], [[micOut, tabOut]]);
  processor.port.onmessage({ data: 'stop' });
  assert.deepEqual([...micOut], [1, -1]);
  assert.deepEqual([...tabOut], [-.5, .5]);
  const packet = new DataView(messages[0]);
  assert.deepEqual([0, 2, 4, 6].map(offset => packet.getInt16(offset, true)), [32767, -16384, -32768, 16384]);
  assert.equal(messages[1].type, 'stopped');
});

test('pausing silences the microphone in the recording and transcription without dropping the tab', async () => {
  const packets = [];
  let Processor;
  const source = await readFile(new URL('../public/meeting-audio.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    sampleRate: 16000,
    AudioWorkletProcessor: class { port = { postMessage: packet => packets.push(packet) }; },
    registerProcessor: (_, implementation) => { Processor = implementation; },
  });
  const processor = new Processor();
  const mic = Float32Array.of(1);
  const tab = Float32Array.of(-1);
  const micOut = new Float32Array(1);
  const tabOut = new Float32Array(1);
  const render = () => processor.process([[mic], [tab]], [[micOut, tabOut]]);
  const message = data => processor.port.onmessage({ data });
  message('pause-mic');
  message('start');
  render();
  assert.deepEqual([micOut[0], tabOut[0]], [0, -1]);
  message('resume-mic');
  render();
  assert.deepEqual([micOut[0], tabOut[0]], [1, -1]);
  message('pause-mic');
  render();
  assert.deepEqual([micOut[0], tabOut[0]], [0, -1]);
  message('stop');
  const packet = new DataView(packets[0]);
  assert.deepEqual([0, 2, 4, 6, 8, 10].map(offset => packet.getInt16(offset, true)),
    [0, -32768, 32767, -32768, 0, -32768]);
});

function installCaptureMocks({ silentTab = false } = {}) {
  const connections = [];
  const captured = [];
  let worklet;
  let socket;
  const track = type => Object.assign(new EventTarget(), {
    type, enabled: true, readyState: 'live', getSettings: () => ({ displaySurface: 'browser' }),
    stop() { this.readyState = 'ended'; },
  });
  class Stream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(track => track.type === 'audio'); }
    getVideoTracks() { return this.tracks.filter(track => track.type === 'video'); }
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
    getDisplayMedia: async () => {
      const tab = new Stream(silentTab ? [track('video')] : [track('audio'), track('video')]);
      captured.push(tab);
      return tab;
    },
    getUserMedia: async () => {
      const mic = new Stream([track('audio')]);
      captured.push(mic);
      return mic;
    },
  } } });
  globalThis.MediaStream = Stream;
  globalThis.AudioContext = class {
    state = 'running';
    sampleRate = 16000;
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => { this.state = 'closed'; };
    createMediaStreamDestination = () => ({ stream: new Stream([track('audio')]) });
    createMediaStreamSource = stream => {
      assert.equal(stream.getVideoTracks().length, 0);
      return { connect: (node, _, input) => connections.push([stream.getAudioTracks()[0], node, input]) };
    };
  };
  globalThis.AudioWorkletNode = class extends EventTarget {
    constructor() { super(); worklet = this; }
    connect() {}
    commands = [];
    port = {
      postMessage: command => {
        this.commands.push(command);
        if (command === 'stop') this.port.onmessage({ data: { type: 'stopped' } });
      },
    };
  };
  globalThis.MediaRecorder = class extends EventTarget {
    static isTypeSupported() { return true; }
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['audio']) }));
      this.dispatchEvent(new Event('stop'));
    }
  };
  globalThis.WebSocket = class extends EventTarget {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url) {
      super();
      this.url = new URL(url);
      socket = this;
      queueMicrotask(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
      });
    }
    send(value) {
      this.sent.push(value);
      if (value === '{"type":"CloseStream"}') this.close();
    }
    close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    result(channel, text, final, at) {
      const data = JSON.stringify({
        type: 'Results', channel_index: channel === null ? undefined : [channel, 2], is_final: final,
        channel: { alternatives: [{ transcript: text, words: [{ word: text, speaker: 0, start: at, end: at + .1 }] }] },
      });
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  };
  return { connections, captured, socket: () => socket, worklet: () => worklet };
}

test('combined capture keeps recorder and guest separate even with identical provider speaker IDs', async () => {
  const mock = installCaptureMocks();
  let live;
  const run = await startRecording({
    source: 'combined', personalMic: true,
    token: async () => ({ token: 'test' }), update: update => { live = update; },
    interrupted: assert.fail,
  });
  const socket = mock.socket();
  assert.equal(socket.url.searchParams.get('language'), 'en-IN');
  assert.equal(socket.url.searchParams.get('endpointing'), '500');
  assert.equal(socket.url.searchParams.get('punctuate'), 'true');
  assert.equal(socket.url.searchParams.get('multichannel'), 'true');
  assert.equal(socket.url.searchParams.get('channels'), '2');
  assert.equal(socket.url.searchParams.get('encoding'), 'linear16');
  assert.deepEqual(mock.connections.map(([track, , input]) => [track, input]), [
    [mock.captured[1].getAudioTracks()[0], 0],
    [mock.captured[0].getAudioTracks()[0], 1],
  ]);
  const pcm = new ArrayBuffer(16);
  mock.worklet().port.onmessage({ data: pcm });
  assert.equal(socket.sent[0], pcm);
  socket.result(0, 'local', false, .8);
  socket.result(null, 'unattributed', true, .9);
  socket.result(1, 'remote', true, .4);
  assert.deepEqual(live.partial.map(line => line.speaker), ['host']);
  assert.deepEqual(live.lines.map(line => line.speaker), ['r0']);
  socket.result(0, 'local', true, .8);
  const saved = await run.stop();
  assert.deepEqual(saved.lines.map(line => line.speaker), ['r0', 'host']);
  assert.equal(saved.audio.type, 'audio/webm');
  assert.equal(socket.sent.length, 2, 'local WebM must not enter the raw PCM connection');
  assert.ok(mock.captured.every(stream => stream.getTracks().every(track => track.readyState === 'ended')));
});

test('live recording joins provider chunks, replaces interim text and saves the last spoken tail', async () => {
  const mock = installCaptureMocks();
  let live;
  const run = await startRecording({
    source: 'combined', personalMic: true,
    token: async () => ({ token: 'test' }), update: value => { live = value; }, interrupted: assert.fail,
  });
  try {
    mock.socket().result(0, 'I will finish', true, 0);
    mock.socket().result(0, 'the test', false, .2);
    assert.equal(live.lines.length, 0);
    assert.equal(live.partial[0].text, 'I will finish the test');
    mock.socket().result(0, 'the testing', true, .2);
    mock.socket().result(1, 'Okay.', true, .3);
    mock.socket().result(0, 'by Thursday.', false, .4);
    assert.equal(live.partial[0].text, 'I will finish the testing by Thursday.');
  } finally {
    const saved = await run.stop();
    assert.deepEqual(saved.lines.map(row => row.text), ['I will finish the testing by Thursday.', 'Okay.']);
    assert.ok(saved.lines.every(row => !('tokens' in row) && !('provisional' in row)));
  }
});

test('declining personal mic attribution never applies the recorder name to mic speakers', async () => {
  const mock = installCaptureMocks();
  const run = await startRecording({
    source: 'combined', personalMic: false, language: 'en',
    token: async () => ({ token: 'test' }), update() {}, interrupted: assert.fail,
  });
  mock.socket().result(0, 'local', true, .1);
  mock.socket().result(1, 'remote', true, .2);
  const saved = await run.stop();
  assert.deepEqual(saved.lines.map(line => line.speaker), ['m0', 'r0']);
  assert.equal(normalizeSpeaker('host', true, false), 'mic');
  assert.equal(speakerName({ names: { host: 'Anika' } }, 'm0'), 'Mic speaker 1');
  assert.equal(ownerName({ names: { host: 'Anika' } }, 'host'), 'Anika');
});

test('combined capture can start mic-paused, then resume and pause without reopening the streams', async () => {
  const mock = installCaptureMocks();
  const run = await startRecording({
    source: 'combined', micPaused: true, language: 'en',
    token: async () => ({ token: 'test' }), update() {}, interrupted: assert.fail,
  });
  const [tab, mic] = mock.captured.map(stream => stream.getAudioTracks()[0]);
  try {
    assert.equal(mic.enabled, false);
    assert.equal(tab.enabled, true);
    assert.deepEqual(mock.worklet().commands, ['pause-mic', 'start']);
    assert.equal(run.setMicPaused(false), true);
    assert.equal(mic.enabled, true);
    assert.equal(run.setMicPaused(true), true);
    assert.equal(mic.enabled, false);
    assert.equal(tab.enabled, true);
    assert.deepEqual(mock.worklet().commands.slice(2), ['resume-mic', 'pause-mic']);
    assert.equal(mock.captured.length, 2);
  } finally {
    await run.stop();
  }
  assert.equal(run.setMicPaused(false), false);
});

test('a shared tab without audio stops before asking for the mic or provider token', async () => {
  const mock = installCaptureMocks({ silentTab: true });
  await assert.rejects(startRecording({
    source: 'combined', language: 'en', token: assert.fail, update: assert.fail, interrupted: assert.fail,
  }), /turn on Share tab audio/);
  assert.equal(mock.captured.length, 1);
  assert.equal(mock.captured[0].getVideoTracks()[0].readyState, 'ended');
});
