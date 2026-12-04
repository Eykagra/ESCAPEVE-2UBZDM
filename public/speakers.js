export function speakerChannel(speaker) {
  if (speaker === 'host' || speaker === 'mic' || /^m\d{1,5}$/.test(speaker)) return 'microphone';
  if (speaker === 'tab' || /^[rp]\d{1,5}$/.test(speaker)) return 'tab';
  return null;
}

export function canRenameSpeaker(speaker) {
  return speaker === 'host' || /^[smrp]\d{1,5}$/.test(speaker);
}

export function normalizeSpeaker(speaker, combined, personalMic) {
  if (typeof speaker !== 'string') return 'unknown';
  if (!combined) return /^s\d{1,5}$/.test(speaker) ? speaker : 'unknown';
  const channel = speakerChannel(speaker);
  if (channel === 'microphone') return personalMic ? 'host' : speaker === 'host' ? 'mic' : speaker;
  return channel === 'tab' ? speaker : 'unknown';
}

export function speakerName(meeting, id) {
  const renamed = meeting.names?.[id];
  if (renamed) return renamed;
  if (id === 'host') return meeting.personalMic ? 'You' : 'Recorder';
  if (id === 'mic') return 'Microphone speaker';
  if (id === 'tab') return 'Unidentified remote speaker';
  const prefix = { s: 'Speaker ', m: 'Mic speaker ', r: 'Remote speaker ', p: 'Participant ' };
  if (/^[smrp]\d{1,5}$/.test(id)) return prefix[id[0]] + (Number(id.slice(1)) + 1);
  return 'Unidentified speaker';
}

export function ownerName(meeting, owner) {
  if (!owner || ['unknown', 'mic', 'tab'].includes(owner)) return 'Unassigned';
  return canRenameSpeaker(owner) ? speakerName(meeting, owner) : owner;
}
