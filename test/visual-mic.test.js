import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { micLogits } from '../public/mic-network.js';
import { detectMic } from '../public/mic-detector.js';
import { VisualMicGate, VISUAL_LEASE_MS } from '../public/visual-mic.js';

test('browser CNN logits match the trained PyTorch network', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/meet-mic/inference-parity.json', import.meta.url)));
  for (let i = 0; i < fixture.pixels.length; i++) {
    const actual = micLogits(fixture.pixels[i]);
    for (let c = 0; c < actual.length; c++) assert.ok(Math.abs(actual[c] - fixture.logits[i][c]) < .0001,
      `sample ${i}, class ${c}: JS ${actual[c]}, PyTorch ${fixture.logits[i][c]}`);
  }
});

test('automatic detector handles supplied screenshots, transformed layouts, and missing toolbar context', async () => {
  const frames = JSON.parse(await readFile(new URL('./fixtures/meet-mic/detector-frames.json', import.meta.url)));
  for (const fixture of frames) {
    const result = detectMic({ ...fixture, data: inflateSync(Buffer.from(fixture.rgba, 'base64')) });
    assert.equal(result.state, fixture.expected, fixture.name);
    if (result.state !== 'unknown') assert.ok(result.confidence >= .985, fixture.name);
  }
});

test('visual gate requires sustained fresh unmuted evidence and immediately revokes on muted or unknown', () => {
  const gate = new VisualMicGate();
  assert.deepEqual(gate.observe('unmuted', 1000, 1000), { state: 'unknown', until: 0 });
  assert.deepEqual(gate.observe('unmuted', 1100, 1100), { state: 'unmuted', until: 1100 + VISUAL_LEASE_MS });
  assert.deepEqual(gate.observe('muted', 1200, 1200), { state: 'muted', until: 0 });
  assert.equal(gate.observe('unmuted', 1300, 1300).until, 0);
  assert.ok(gate.observe('unmuted', 1400, 1400).until > 1400);
  assert.equal(gate.observe('unknown', 1500, 1500).until, 0);
  assert.equal(gate.observe('unmuted', 1600, 1600).until, 0);
  assert.equal(gate.observe('unmuted', 1600, 1650).until, 0, 'repeated frames cannot renew a lease');
  assert.equal(gate.observe('unmuted', 1700, 2700).until, 0, 'stale frames cannot open the mic');
  assert.equal(gate.observe('unmuted', 2900, 2800).until, 0, 'future timestamps cannot open the mic');
  assert.equal(gate.observe('unmuted', 3000, 3000).until, 0, 'recovery requires a new confirmation');
});
