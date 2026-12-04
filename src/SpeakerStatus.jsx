const messages = {
  disabled: 'Automatic Meet names are off. Voices use generic speaker labels. You can rename speakers in the saved transcript.',
  waiting: 'Waiting for participant data from the Meet extension. Automatic names are not verified yet.',
  stale: 'The Meet participant signal was lost or expired. Automatic names are unavailable until it reconnects.',
  no_participants: 'Meet is connected, but no participant tiles were detected. Names cannot be attached yet.',
  missing_self: 'Participant names were received, but your own Meet tile could not be identified. Automatic voice matching is unavailable.',
  overlap: 'Multiple remote participants appear to be speaking. Ambiguous turns keep anonymous labels.',
  speaking: 'A remote speaking indicator is detected. Names are attached only when the signal matches enough of a transcript segment.',
  waiting_for_speech: 'Participants are detected. Waiting for a remote speaking indicator; participant names alone do not identify a voice.',
};
const reasons = {
  matched: 'Matched to a participant', short_segment: 'Segment too short to verify',
  no_participants: 'No participant tiles', missing_self: 'Your own tile was not identified',
  overlap: 'Overlapping remote speakers', no_speaking_signal: 'No remote speaking indicator',
  insufficient_coverage: 'Missing or delayed participant observations',
  insufficient_evidence: 'Speaking evidence was not conclusive',
};

export default function SpeakerStatus({ diagnostics, saved = false }) {
  if (!diagnostics) return saved ? <section className="panel speaker-status"><div className="section-head"><h2>Speaker naming</h2></div><p className="secondary">Speaker diagnostics were not saved for this recording. Its missing participant names cannot be diagnosed retrospectively.</p></section> : null;
  const people = saved ? diagnostics.participantsSeen : diagnostics.participants;
  return <section className="panel speaker-status no-print" aria-label="Speaker naming status">
    <div className="section-head"><h2>Speaker naming</h2><span className="pill quiet">{!diagnostics.enabled ? 'Off' : saved ? 'Recording diagnostics' : diagnostics.connected ? 'Meet connected' : 'Meet not connected'}</span></div>
    <p role="status">{saved && diagnostics.enabled ? 'At recording stop: ' : ''}{messages[diagnostics.status] || 'Speaker naming status unavailable.'}</p>
    {people?.length > 0 && <ul className="participant-status">{people.map(person => <li key={person.id}><strong>{person.name}</strong>{!saved && <span>{person.self ? 'You' : person.speaking ? 'Speaking indicator active' : 'No speaking indicator'}</span>}<small>Participant ID: {person.id}</small></li>)}</ul>}
    {diagnostics.enabled && <p className="secondary">{diagnostics.attributedSegments} remote segments named · {diagnostics.unattributedSegments} kept anonymous{saved ? ` · ${diagnostics.observations} participant observations` : ''}</p>}
    {saved && diagnostics.enabled && Object.keys(diagnostics.reasons || {}).length > 0 && <ul>{Object.entries(diagnostics.reasons).map(([reason, count]) => <li key={reason}>{reasons[reason] || reason}: {count}</li>)}</ul>}
    {!saved && diagnostics.enabled && diagnostics.speakingObservations === 0 && diagnostics.observations > 0 && <p className="secondary">No remote speech signal has been seen yet. Have the other participant speak and check this status before continuing.</p>}
  </section>;
}
