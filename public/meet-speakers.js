export class MeetSpeakerTracker {
  samples = [];
  people = new Map();
  aliases = new Map();
  self = null;
  startedAt = null;
  roster = [];
  lastObservedAt = 0;
  observations = 0;
  speakingObservations = 0;
  outcomes = {};

  start(at) {
    this.startedAt = at;
    // Events from before capture must never identify recorded speech.
    this.samples = [];
    this.outcomes = {};
    this.observations = 0;
    this.speakingObservations = 0;
  }

  observe(participants, observedAt) {
    if (!Array.isArray(participants) || !Number.isFinite(observedAt)) return;
    if (observedAt === 0) { this.lastObservedAt = 0; this.roster = []; return; }
    if (observedAt < this.lastObservedAt) return;
    const roster = participants.filter(person => person && typeof person.id === 'string' &&
      typeof person.name === 'string' && person.id && person.name.trim()).slice(0, 100);
    const unique = new Map(roster.map(person => [person.id, person]));
    const locals = [...unique.values()].filter(person => person.self === true);
    const local = locals.length === 1 ? locals[0] : null;
    this.lastObservedAt = observedAt;
    this.roster = [...unique.values()].map(person => ({
      id: person.id.slice(0, 200), name: person.name.trim().slice(0, 70),
      self: person.self === true, speaking: person.speaking === true,
    }));
    if (local) {
      this.self = { id: local.id, name: local.name.trim().slice(0, 70) };
    }
    for (const person of unique.values()) {
      this.people.set(person.id, { id: person.id, name: person.name.trim().slice(0, 70) });
    }
    if (this.startedAt === null || observedAt < this.startedAt) return;
    const active = local ? [...unique.values()].filter(person => person.id !== local.id && person.speaking === true) : [];
    this.observations++;
    if (active.length) this.speakingObservations++;
    this.samples.push({
      at: (observedAt - this.startedAt) / 1000,
      participant: active.length === 1 ? active[0].id : null,
      reason: !roster.length ? 'no_participants' : !local ? 'missing_self' : active.length > 1 ? 'overlap' : 'no_speaking_signal',
    });
  }

  identify(line, { final = false } = {}) {
    const finish = (reason, result = line) => {
      if (final) this.outcomes[reason] = (this.outcomes[reason] || 0) + 1;
      return result;
    };
    if (!Number.isFinite(line.end) || line.end - line.start < .25) return finish('short_segment');
    const candidates = new Map();
    const reasons = new Map();
    let covered = 0;
    // Keep the original provider speaker on the line until there is enough
    // timestamped, single-speaker evidence across the spoken segment.
    for (let i = this.samples.length - 1; i >= 0; i--) {
      const sample = this.samples[i];
      if (sample.at > line.end) continue;
      if (sample.at + .4 < line.start) break;
      const next = this.samples[i + 1]?.at ?? Infinity;
      const end = Math.min(next, sample.at + .4, line.end);
      const overlap = Math.max(0, end - Math.max(sample.at, line.start));
      if (!overlap) continue;
      covered += overlap;
      reasons.set(sample.reason, (reasons.get(sample.reason) || 0) + overlap);
      if (sample.participant) candidates.set(sample.participant,
        (candidates.get(sample.participant) || 0) + overlap);
    }
    const duration = line.end - line.start;
    const ordered = [...candidates].sort((a, b) => b[1] - a[1]);
    const best = ordered[0];
    if (covered < duration * .8) return finish('insufficient_coverage');
    if (!best) return finish([...reasons].sort((a, b) => b[1] - a[1])[0]?.[0] || 'no_speaking_signal');
    if (best[1] < .4 || best[1] < duration * .8 || (ordered[1]?.[1] || 0) > duration * .1) return finish('insufficient_evidence');
    if (!this.aliases.has(best[0])) this.aliases.set(best[0], 'p' + this.aliases.size);
    return finish('matched', { ...line, speaker: this.aliases.get(best[0]), originalSpeaker: line.speaker });
  }

  diagnostics(enabled, now = Date.now()) {
    const fresh = this.lastObservedAt > 0 && now - this.lastObservedAt <= 2200;
    const participants = fresh ? this.roster : [];
    const local = participants.filter(person => person.self);
    const active = participants.filter(person => !person.self && person.speaking);
    const status = !enabled ? 'disabled' : !fresh ? (this.observations ? 'stale' : 'waiting') :
      !participants.length ? 'no_participants' : local.length !== 1 ? 'missing_self' :
      active.length > 1 ? 'overlap' : active.length === 1 ? 'speaking' : 'waiting_for_speech';
    return {
      version: 1, enabled, status, connected: enabled && fresh,
      lastObservedAt: this.lastObservedAt, participants,
      participantsSeen: [...this.people.values()], observations: this.observations,
      speakingObservations: this.speakingObservations,
      attributedSegments: this.outcomes.matched || 0,
      unattributedSegments: Object.entries(this.outcomes).reduce((sum, [reason, count]) => sum + (reason === 'matched' ? 0 : count), 0),
      reasons: { ...this.outcomes },
    };
  }

  get names() {
    const names = {};
    if (this.self) names.host = this.self.name;
    for (const [id, alias] of this.aliases) names[alias] = this.people.get(id)?.name || '';
    return names;
  }

  get identities() {
    const identities = {};
    if (this.self) identities.host = { participantId: this.self.id, name: this.self.name };
    for (const [id, alias] of this.aliases) {
      identities[alias] = { participantId: id, name: this.people.get(id)?.name || '' };
    }
    return identities;
  }
}
