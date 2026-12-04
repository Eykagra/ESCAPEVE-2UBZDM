function readMeetState(controls) {
  let inCall = false;
  const micStates = [];
  for (const control of controls) {
    const label = (control.getAttribute('aria-label') || '').trim();
    if (/^(leave (call|meeting)|end call)\b/i.test(label) && !control.disabled) inCall = true;
    const turnOff = /^(turn off|mute)( your)? (microphone|mic)\b/i.test(label);
    const turnOn = /^(turn on|unmute)( your)? (microphone|mic)\b/i.test(label);
    if (!turnOff && !turnOn) continue;
    const data = control.getAttribute('data-is-muted');
    if (control.disabled || control.getAttribute('aria-disabled') === 'true' ||
        (data !== null && data !== String(turnOn))) return 'unknown';
    micStates.push(turnOn ? 'muted' : 'unmuted');
  }
  return inCall && micStates.length === 1 ? micStates[0] : 'unknown';
}

function visibleMeetIndicator(element, tile, styleOf) {
  for (let current = element; current; current = current.parentElement) {
    const style = styleOf(current);
    if (style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || Number(style.opacity) === 0) return false;
    if (current === tile) return true;
  }
  return false;
}

function readMeetSpeaking(tile, styleOf) {
  const explicit = tile.getAttribute('data-is-speaking');
  if (explicit === 'false' || tile.getAttribute('data-is-muted') === 'true') return false;
  const mutedIcons = Array.from(tile.querySelectorAll('.JHK7jb.FTMc0c'));
  if (mutedIcons.some(icon => visibleMeetIndicator(icon, tile, styleOf))) return false;
  if (explicit === 'true') return true;

  // Verified against the current Meet stylesheet. These classes select
  // positive audio levels on both the sprite-based bars and avatar rings.
  // gjg47c is the idle state. Bar heights remain fixed while sprites animate.
  const positiveLevels = ['OgVli', 'HX2H7', 'wEsLMd', 'Oaajhc', 'I8fSpb'];
  const indicators = Array.from(tile.querySelectorAll('.IisKdb, .DYfzY'));
  return indicators.some(indicator => !indicator.classList.contains('gjg47c') &&
    positiveLevels.some(level => indicator.classList.contains(level)) &&
    visibleMeetIndicator(indicator, tile, styleOf));
}

function readMeetParticipants(root, styleOf = getComputedStyle) {
  const participants = new Map();
  for (const tile of root.querySelectorAll('[data-participant-id]')) {
    const id = tile.getAttribute('data-participant-id');
    const name = tile.querySelector('.XEazBc .notranslate')?.textContent?.trim();
    if (!id || !name || participants.has(id)) continue;
    const self = tile.getAttribute('data-is-self') === 'true' ||
      Boolean(tile.querySelector('button[aria-label="Reframe"]') &&
        tile.querySelector('button[aria-label="Backgrounds and effects"]'));
    participants.set(id, {
      id: id.slice(0, 200), name: name.slice(0, 70), self,
      speaking: readMeetSpeaking(tile, styleOf),
    });
    if (participants.size === 100) break;
  }
  const result = [...participants.values()];
  // Multiple self candidates indicate an unsupported layout.
  if (result.filter(participant => participant.self).length !== 1) {
    result.forEach(participant => { participant.self = false; });
  }
  return result;
}
