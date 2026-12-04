import test from 'node:test';
import assert from 'node:assert/strict';
import { activeLines, formatTime, waveformBars } from '../src/audio-utils.js';

test('playback highlights overlapping turns and clears in timestamped silence', () => {
  const lines = [{ start: 1, end: 3 }, { start: 2, end: 4 }, { start: 7, end: 8 }];
  assert.deepEqual(activeLines(lines, 2.5, 10), [true, true, false]);
  assert.deepEqual(activeLines(lines, 5, 10), [false, false, false]);
  assert.deepEqual(activeLines(lines, 10, 10), [false, false, false]);
  assert.deepEqual(activeLines([{ start: 0 }, { start: 5 }], 5, 20), [false, true]);
  assert.deepEqual(activeLines([{ start: 0 }], 9, 20), [false]);
});

test('waveform reduction preserves brief peaks, silence, and short recordings', () => {
  assert.deepEqual(waveformBars([0, 0, 1, 0, 0, .5], 3), [0, 1, .5]);
  assert.deepEqual(waveformBars([0, 0], 180), [0, 0]);
  assert.deepEqual(waveformBars([]), []);
  assert.equal(formatTime(3661), '01:01:01');
  assert.equal(formatTime(Infinity), '00:00');
});
