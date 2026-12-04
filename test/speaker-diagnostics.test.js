import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpeakerDiagnostics } from '../server/speaker-diagnostics.js';

test('saved diagnostics allow only bounded known fields and preserve disabled mode', () => {
  assert.equal(normalizeSpeakerDiagnostics(undefined), null);
  const diagnostics = normalizeSpeakerDiagnostics({
    version: 1, enabled: false, connected: true, status: 'speaking',
    participantsSeen: [{ id: 'r', name: 'Guest', secret: 'discard' }],
    observations: Infinity, attributedSegments: 999,
    reasons: { matched: 2, no_speaking_signal: 3, malicious: 999 },
  });
  assert.equal(diagnostics.status, 'disabled');
  assert.equal(diagnostics.connected, false);
  assert.equal(diagnostics.observations, 0);
  assert.equal(diagnostics.attributedSegments, 2);
  assert.equal(diagnostics.unattributedSegments, 3);
  assert.equal(diagnostics.participantsSeen[0].secret, undefined);
  assert.equal(diagnostics.reasons.malicious, undefined);
});
