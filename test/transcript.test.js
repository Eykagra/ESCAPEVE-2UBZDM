import assert from 'node:assert/strict';
import test from 'node:test';
import { alignWords, timedWords, validWords } from '../public/transcript-words.js';
import { editTranscript, refineTranscript, editAction, preserveEditedActions, transcriptFingerprint } from '../server/transcript.js';
import { createAI } from '../server/ai.js';
import { transcriptionAudio } from '../server/audio-refinement.js';

const meeting = () => ({ duration: 10, names: { host: 'Alex', r0: 'Priya' }, lines: [
  { speaker: 'host', start: 0, end: 4, text: 'I will finish backend tests by Friday.', words: timedWords('I will finish backend tests by Friday.', 0, 4, false) },
  { speaker: 'r0', start: 5, end: 9, text: 'We agreed to launch Monday.', words: timedWords('We agreed to launch Monday.', 5, 9, false) },
], notes: { actions: [{ id: 'task', text: 'Finish backend tests', owner: 'host', due: 'Friday', sourceLines: [0], completed: true }] } });

test('word alignment retains measured anchors and marks corrections and inserted words approximate', () => {
  const original = timedWords('Finish backend tests Friday.', 2, 6, false);
  const words = alignWords(original, 'Finish backend testing by Friday.');
  assert.equal(words.map(word => word.text).join(' '), 'Finish backend testing by Friday.');
  assert.deepEqual([words[0].start, words[0].end, words[0].approximate], [2, 3, false]);
  assert.equal(words.find(word => word.text === 'testing').approximate, true);
  assert.equal(words.find(word => word.text === 'by').approximate, true);
  assert.equal(words.at(-1).end, 6);
  assert.equal(validWords('Finish backend testing by Friday.', words, 2, 6).length, 5);
  assert.equal(validWords('Different words', words, 2, 6).length, 0);
  assert.throws(() => alignWords(original, 'Completely unrelated invented conversation here'), /differs too much/);
});

test('alignment handles deletions, punctuation, repetition and long transcripts without reordering words', () => {
  const original = timedWords('I I will finish the tests Friday', 0, 7, false);
  const aligned = alignWords(original, 'I will finish tests Friday.');
  assert.equal(aligned.map(word => word.text).join(' '), 'I will finish tests Friday.');
  assert.ok(aligned.every((word, i) => !i || word.start >= aligned[i - 1].start));
  const long = timedWords(Array.from({ length: 1800 }, (_, i) => `word${i}`).join(' '), 0, 1800, false);
  assert.equal(alignWords(long, long.map(word => word.text).join(' ')).length, 1800);
});

test('audio refinement preserves line indices and speakers, and transcript edits keep audio bounds', () => {
  const source = meeting();
  const updated = refineTranscript(source, 'I will finish backend testing by Friday. We agreed to launch Monday.');
  assert.deepEqual(updated.lines.map(line => line.speaker), ['host', 'r0']);
  assert.equal(updated.lines[0].text, 'I will finish backend testing by Friday.');
  assert.equal(updated.lines[1].start, 5);
  assert.equal(updated.notesStale, true);
  assert.notEqual(transcriptFingerprint(source), transcriptFingerprint(updated));
  assert.equal(source.lines[0].text, 'I will finish backend tests by Friday.');
  const edited = editTranscript(updated, { lineIndex: 0, text: 'I will finish backend testing by Thursday.', expectedText: updated.lines[0].text });
  assert.equal(edited.lines[0].end, 4);
  assert.equal(edited.lines[0].words.at(-1).approximate, true);
  assert.throws(() => editTranscript(edited, { lineIndex: 0, text: 'Anything', expectedText: 'Outdated' }), { status: 409 });
  assert.throws(() => editTranscript(edited, { lineIndex: 2, text: 'Anything' }), { status: 400 });
});

test('manual task edits persist across generation without deleting other tasks from the same source', () => {
  const source = meeting();
  const action = editAction(source, { actionId: 'task', expectedAction: ['Finish backend tests', 'host', 'Friday'],
    action: { text: 'Ship tests', owner: 'Priya', due: '2026-12-11' } });
  assert.equal(action.owner, 'r0'); assert.equal(action.completed, true);
  const merged = preserveEditedActions({ actions: [
    { id: 'new', text: 'Finish backend tests', sourceLines: [0] },
    { id: 'other', text: 'Publish documentation', sourceLines: [0] },
  ] }, source.notes.actions);
  assert.deepEqual(merged.map(action => action.text), ['Publish documentation', 'Ship tests']);
  assert.equal(merged[1].due, '2026-12-11');
  assert.throws(() => editAction(source, { actionId: 'task', action: { text: '', owner: '', due: '' } }), { status: 400 });
  assert.throws(() => editAction(source, { actionIndex: '__proto__', action: { text: 'Task', owner: '', due: '' } }), { status: 404 });
});

test('saved audio beyond the API limit is compressed locally before upload', async () => {
  const audio = Buffer.alloc(24_000_100);
  audio.write('RIFF', 0); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(48000, 24); audio.writeUInt32LE(96000, 28); audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34);
  audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
  const prepared = await transcriptionAudio(audio);
  assert.equal(prepared.type, 'audio/mpeg');
  assert.ok(prepared.audio.length > 0 && prepared.audio.length < 25_000_000);
  const small = Buffer.from('small recording');
  assert.equal((await transcriptionAudio(small)).audio, small);
});

test('file transcription sends multipart audio without leaking credentials or requesting unsupported timestamps', async () => {
  const ai = createAI({ apiKey: 'test-only', fetchImpl: async (url, request) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(request.body.get('model'), 'gpt-transcribe');
    assert.equal(await request.body.get('file').text(), 'audio');
    assert.equal(request.body.has('timestamp_granularities'), false);
    assert.equal(request.headers['Content-Type'], undefined);
    return Response.json({ text: 'Corrected transcript.' });
  } });
  assert.equal(await ai.transcribe(Buffer.from('audio')), 'Corrected transcript.');
});
