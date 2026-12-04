import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const path = name => new URL('../' + name, import.meta.url);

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
