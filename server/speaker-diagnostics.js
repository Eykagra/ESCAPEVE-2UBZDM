const statuses = new Set(['disabled', 'waiting', 'stale', 'no_participants', 'missing_self', 'overlap', 'speaking', 'waiting_for_speech']);
const reasonCodes = new Set(['matched', 'short_segment', 'no_participants', 'missing_self', 'overlap', 'no_speaking_signal', 'insufficient_coverage', 'insufficient_evidence']);
const count = value => Number.isFinite(value) ? Math.max(0, Math.min(100000, Math.floor(value))) : 0;
const clean = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';

export function normalizeSpeakerDiagnostics(value) {
  if (!value || typeof value !== 'object' || value.version !== 1) return null;
  const enabled = value.enabled === true;
  const people = input => Array.isArray(input) ? input.slice(0, 100).filter(person => clean(person?.id, 200) && clean(person?.name, 70)).map(person => ({
    id: clean(person.id, 200), name: clean(person.name, 70), self: person.self === true, speaking: person.speaking === true,
  })) : [];
  const reasons = value.reasons && typeof value.reasons === 'object'
    ? Object.fromEntries(Object.entries(value.reasons).filter(([key]) => reasonCodes.has(key)).map(([key, number]) => [key, count(number)])) : {};
  return {
    version: 1, enabled, status: enabled ? (statuses.has(value.status) && value.status !== 'disabled' ? value.status : 'waiting') : 'disabled',
    connected: enabled && value.connected === true,
    lastObservedAt: Number.isFinite(value.lastObservedAt) ? Math.max(0, Math.min(value.lastObservedAt, Date.now())) : 0,
    participants: people(value.participants), participantsSeen: people(value.participantsSeen),
    observations: count(value.observations), speakingObservations: count(value.speakingObservations),
    attributedSegments: reasons.matched || 0,
    unattributedSegments: Object.entries(reasons).reduce((sum, [reason, number]) => sum + (reason === 'matched' ? 0 : number), 0),
    reasons,
  };
}
