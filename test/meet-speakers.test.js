import assert from 'node:assert/strict';
import test from 'node:test';
import { MeetSpeakerTracker } from '../public/meet-speakers.js';
import { canRenameSpeaker, normalizeSpeaker, ownerName, speakerChannel } from '../public/speakers.js';

const local = { id: 'local', name: 'Eykagra', self: true, speaking: false };
const remote = { id: 'remote', name: 'Guest', self: false, speaking: true };
const speech = { speaker: 'r0', start: 0, end: 1.2, text: 'I will send the draft.' };

function observe(tracker, participants, from = 0, to = 1.5) {
  for (let second = from; second < to; second += .25) {
    tracker.observe(participants, 1000 + second * 1000);
  }
}

test('single-speaker evidence labels a remote turn and keeps the original speech-provider ID', () => {
  const tracker = new MeetSpeakerTracker();
  tracker.start(1000);
  observe(tracker, [local, remote]);
  const line = tracker.identify(speech);
  assert.equal(line.speaker, 'p0');
  assert.equal(line.originalSpeaker, 'r0');
  assert.deepEqual(tracker.names, { host: 'Eykagra', p0: 'Guest' });
  assert.deepEqual(tracker.identities.p0, { participantId: 'remote', name: 'Guest' });
  assert.equal(speakerChannel('p0'), 'tab');
  assert.equal(canRenameSpeaker('p0'), true);
  assert.equal(normalizeSpeaker('p0', true, true), 'p0');
  assert.equal(ownerName({ names: tracker.names }, 'p0'), 'Guest');
});

test('overlap, stale indicators, missing local identity, and silence keep the anonymous label', () => {
  const cases = [
    [local, remote, { ...remote, id: 'other' }],
    [local, { ...remote, speaking: false }],
    [{ ...local, self: false }, remote],
  ];
  for (const roster of cases) {
    const tracker = new MeetSpeakerTracker();
    tracker.start(1000);
    observe(tracker, roster);
    assert.equal(tracker.identify(speech).speaker, 'r0');
  }
  const tracker = new MeetSpeakerTracker();
  tracker.start(1000);
  tracker.observe([local, remote], 1000);
  assert.equal(tracker.identify(speech).speaker, 'r0');
});

test('different participants with identical names retain distinct session identities', () => {
  const tracker = new MeetSpeakerTracker();
  tracker.start(1000);
  observe(tracker, [local, remote], 0, 1.5);
  const first = tracker.identify(speech);
  observe(tracker, [local, { ...remote, id: 'other' }], 2, 3.5);
  const second = tracker.identify({ ...speech, start: 2, end: 3.2 });
  assert.equal(first.speaker, 'p0');
  assert.equal(second.speaker, 'p1');
  assert.equal(tracker.names.p0, tracker.names.p1);
  assert.notEqual(tracker.identities.p0.participantId, tracker.identities.p1.participantId);
});

test('state collected before capture cannot label audio after capture starts', () => {
  const tracker = new MeetSpeakerTracker();
  observe(tracker, [local, remote]);
  tracker.start(5000);
  assert.equal(tracker.identify(speech).speaker, 'r0');
});

test('diagnostics distinguish connection, participant identity, speaking, overlap and stale signals', () => {
  const tracker = new MeetSpeakerTracker();
  tracker.start(1000);
  assert.equal(tracker.diagnostics(false, 1000).status, 'disabled');
  assert.equal(tracker.diagnostics(true, 1000).status, 'waiting');
  tracker.observe([local, { ...remote, speaking: false }], 1000);
  assert.equal(tracker.diagnostics(true, 1000).status, 'waiting_for_speech');
  tracker.observe([local, remote], 1250);
  assert.equal(tracker.diagnostics(true, 1250).status, 'speaking');
  assert.equal(tracker.diagnostics(true, 1250).participants[1].id, 'remote');
  tracker.observe([local, remote, { ...remote, id: 'other' }], 1500);
  assert.equal(tracker.diagnostics(true, 1500).status, 'overlap');
  tracker.observe([{ ...local, self: false }, remote], 1750);
  assert.equal(tracker.diagnostics(true, 1750).status, 'missing_self');
  tracker.observe([], 2000);
  assert.equal(tracker.diagnostics(true, 2000).status, 'no_participants');
  assert.equal(tracker.diagnostics(true, 4300).status, 'stale');
  tracker.observe([local, remote], 4500);
  assert.equal(tracker.diagnostics(true, 4500).connected, true);
  tracker.observe([], 0);
  assert.equal(tracker.diagnostics(true, 4500).connected, false);
  assert.equal(tracker.diagnostics(true, 4500).status, 'stale');
  assert.equal(tracker.diagnostics(true, 4500).participants.length, 0);
  assert.ok(tracker.diagnostics(true, 4500).participantsSeen.some(person => person.id === 'remote'));
});

test('only finalized remote segments count toward diagnostic outcomes', () => {
  const tracker = new MeetSpeakerTracker();
  tracker.start(1000);
  observe(tracker, [local, remote]);
  tracker.identify(speech);
  assert.equal(tracker.diagnostics(true, 2500).attributedSegments, 0);
  tracker.identify(speech, { final: true });
  tracker.identify({ ...speech, end: .1 }, { final: true });
  const saved = tracker.diagnostics(true, 2500);
  assert.equal(saved.attributedSegments, 1);
  assert.equal(saved.unattributedSegments, 1);
  assert.deepEqual(saved.reasons, { matched: 1, short_segment: 1 });
  for (const [roster, reason] of [
    [[local, { ...remote, speaking: false }], 'no_speaking_signal'],
    [[local, remote, { ...remote, id: 'other' }], 'overlap'],
    [[{ ...local, self: false }, remote], 'missing_self'],
    [[], 'no_participants'],
  ]) {
    const other = new MeetSpeakerTracker();
    other.start(1000); observe(other, roster);
    assert.equal(other.identify(speech, { final: true }).speaker, 'r0');
    assert.equal(other.diagnostics(true, 2500).reasons[reason], 1);
  }
});
