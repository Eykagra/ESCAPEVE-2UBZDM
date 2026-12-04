import test from 'node:test';
import assert from 'node:assert/strict';
import { generateNotes, localNotes, normalizeActions } from '../server/notes.js';

const meeting = {
  id: 'test', title: 'Launch plan', date: '2026-12-04T07:00:00Z', names: { s0: 'Eykagra', s1: 'Priya' },
  lines: [
    { speaker: 's0', start: 1, text: 'I will finish' },
    { speaker: 's0', start: 2, text: 'testing by Thursday.' },
    { speaker: 's1', start: 4, text: 'I will invite five teams and send' },
    { speaker: 's1', start: 6, text: 'onboarding instructions by Friday.' },
    { speaker: 's0', start: 10, text: 'Maybe I will redesign the dashboard.' },
    { speaker: 's0', start: 12, text: 'I will not change pricing.' },
    { speaker: 's0', start: 14, text: 'Can I send the slides?' },
  ],
};

test('fallback actions join fragmented commitments and capture explicit deadlines without taking suggestions', () => {
  const notes = localNotes(meeting);
  assert.equal(notes.actions.length, 2);
  assert.equal(notes.actions[0].text, 'I will finish testing by Thursday.');
  assert.equal(notes.actions[0].owner, 's0');
  assert.equal(notes.actions[0].due, 'Thursday');
  assert.deepEqual(notes.actions[1].sourceLines, [2, 3]);
  assert.equal(notes.actions[1].due, 'Friday');
});

test('action normalization drops invalid evidence, rejects invented deadline and owner, deduplicates and retains completion', () => {
  const action = { text: 'Finish testing', owner: 'Eykagra', due: 'Thursday', sourceLines: [0, 1] };
  const first = normalizeActions([action], meeting)[0];
  const actions = normalizeActions([action, { ...action, sourceLines: [1] },
    { text: 'Invented', owner: 'CEO', due: 'next year', sourceLines: [2] },
    { text: 'No evidence', sourceLines: [1000] }], meeting, [{ ...first, completed: true }]);
  assert.equal(actions.length, 2);
  assert.equal(actions[0].owner, 's0');
  assert.equal(actions[0].completed, true);
  assert.equal(actions[1].owner, '');
  assert.equal(actions[1].due, '');
});

test('AI notes receive complete split-turn context, names, dates and original line indices', async () => {
  let data;
  const notes = await generateNotes(meeting, { configured: true, structured: async (name, schema, instructions, input) => {
    data = input;
    assert.match(instructions, /request followed by acceptance/);
    return { summary: 'Testing and invitations were assigned.', decisions: [], actions: [
      { text: 'Send onboarding invitations to five teams', owner: 'Priya', due: 'Friday', sourceLines: [2, 3] },
    ] };
  } });
  assert.equal(data.transcript.length, meeting.lines.length);
  assert.equal(data.transcript[3].index, 3);
  assert.equal(data.transcript[3].name, 'Priya');
  assert.equal(notes.actions[0].owner, 's1');
  assert.equal(notes.method, 'AI notes');
  assert.equal(notes.version, 2);
});

test('long meetings are processed in full across multiple chunks', async () => {
  const long = { ...meeting, lines: Array.from({ length: 80 }, (_, i) => ({ speaker: 's0', start: i, text: `Line ${i}: ` + 'Meeting discussion. '.repeat(35) })) };
  const seen = new Set();
  let calls = 0;
  await generateNotes(long, { configured: true, structured: async (name, schema, instructions, data) => {
    calls++;
    if (name === 'meeting_summary') return { summary: 'Combined summary' };
    data.transcript.forEach(line => seen.add(line.index));
    return { summary: 'Partial summary', decisions: [], actions: [] };
  } });
  assert.equal(seen.size, 80);
  assert.ok(calls > 2);
});
