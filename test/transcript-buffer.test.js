import assert from 'node:assert/strict';
import test from 'node:test';
import { TranscriptBuffer } from '../public/transcript-buffer.js';

function words(text, start, speaker = 'host') {
  const tokens = text.split(' ').map((text, i) => ({ text, start: start + i * .2, end: start + i * .2 + .15 }));
  return [{ speaker, text, start, end: tokens.at(-1).end, tokens }];
}

test('stable chunks and changing interim text stay in one sentence without duplication', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('I will finish', 0), true);
  buffer.accept(0, words('the test', .6), false);
  assert.equal(buffer.snapshot().lines.length, 0);
  assert.equal(buffer.snapshot().partial[0].text, 'I will finish the test');
  buffer.accept(0, words('the testing by Thursday.', .6), false);
  buffer.accept(0, words('the testing by Thursday.', .6), true);
  assert.equal(buffer.snapshot().partial.length, 0);
  assert.equal(buffer.finish()[0].text, 'I will finish the testing by Thursday.');
  assert.equal(buffer.finish()[0].start, 0);
  assert.equal(buffer.finish()[0].end, 1.35);
});

test('punctuation stays in the same speech block; speaker changes and long pauses split it', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('Ask Dr. Rao.', 0), true);
  buffer.accept(0, words('We agreed.', .6), true);
  buffer.accept(0, words('Another thought', 1.2), true);
  buffer.accept(0, words('Yes', 1.6, 's1'), true);
  buffer.accept(0, words('after a pause', 5, 's1'), true);
  assert.deepEqual(buffer.finish().map(row => row.text), ['Ask Dr. Rao. We agreed. Another thought', 'Yes', 'after a pause']);
});

test('the backend progress question remains one block across final chunks and a thinking pause', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('Hey guys, I want an update', 0), true);
  // A speech endpoint during a brief hesitation is not the end of the thought.
  buffer.accept(0, words('on backend', 3.2), false);
  assert.equal(buffer.snapshot().lines.length, 0);
  assert.deepEqual(buffer.snapshot().partial.map(row => row.text), ['Hey guys, I want an update on backend']);
  buffer.accept(0, words('on backend progress', 3.2), true);
  assert.deepEqual(buffer.finish().map(row => row.text), ['Hey guys, I want an update on backend progress']);
  assert.equal(buffer.finish()[0].start, 0);
});

test('a provider period does not create a second row for the continuation of the same speech', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('Hey guys, I want an update.', 0), true);
  buffer.accept(0, words('On backend progress.', 1.3), true);
  assert.deepEqual(buffer.finish().map(row => row.text), ['Hey guys, I want an update. On backend progress.']);
});

test('long speech blocks wrap at a sentence boundary while preserving every word and timestamp', () => {
  const buffer = new TranscriptBuffer();
  const text = Array(90).fill('discussion').join(' ') + '.';
  const first = words(text, 0);
  const nextStart = first[0].end + .2;
  buffer.accept(0, first, true);
  buffer.accept(0, words('Next sentence.', nextStart), true);
  assert.deepEqual(buffer.finish().map(row => row.text), [text, 'Next sentence.']);
  assert.equal(buffer.finish()[1].start, nextStart);
});

test('interleaved channels accumulate independently and never merge speakers', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('We should', 0), true);
  buffer.accept(1, words('Okay.', .2, 'r0'), true);
  buffer.accept(0, words('launch Monday.', .5), true);
  buffer.accept(1, words('Agreed.', .8, 'r1'), true);
  assert.deepEqual(buffer.finish().map(row => [row.speaker, row.text]), [
    ['host', 'We should launch Monday.'], ['r0', 'Okay.'], ['r1', 'Agreed.'],
  ]);
});

test('overlapping results retain the unseen interim tail when stopping', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(0, words('We will launch Monday.', 0), false);
  buffer.accept(0, words('We will', 0), true);
  assert.equal(buffer.finish()[0].text, 'We will launch Monday.');
  buffer.accept(0, words('We will launch', 0), true);
  assert.equal(buffer.finish()[0].text, 'We will launch Monday.');
  buffer.accept(0, words('We will', 0), true);
  assert.equal(buffer.finish()[0].text, 'We will launch Monday.');
  buffer.accept(0, words('launch Monday.', .4), true);
  assert.equal(buffer.snapshot().partial.length, 0);
  assert.equal(buffer.finish()[0].text, 'We will launch Monday.');
  // A delayed interim replay cannot bring already-finalized words back.
  buffer.accept(0, words('We will launch', 0), false);
  assert.equal(buffer.snapshot().partial.length, 0);
});

test('unknown speaker changes are not guessed or merged', () => {
  const buffer = new TranscriptBuffer();
  buffer.accept(1, words('I will', 0, 'r0'), true);
  buffer.accept(1, words('send it.', .5, 'p0'), true);
  assert.equal(buffer.finish().length, 2);
});
