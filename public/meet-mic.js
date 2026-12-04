const service = 'vinxa-meet-mic';
const leaseMs = 2200;

export function watchMeetMic(track, update, onParticipants = () => {}) {
  const captured = track?.getCaptureHandle?.();
  if (captured?.origin !== 'https://meet.google.com' || !/^vinxa-meet-[\da-f-]{36}$/.test(captured.handle)) {
    throw new Error('Vinxa could not verify the Meet tab. Enable the Vinxa Meet extension, refresh Meet, then select that tab.');
  }
  const id = crypto.randomUUID();
  const request = type => window.postMessage({ service, type, id, handle: captured.handle }, location.origin);
  let expire;
  let lastObserved = 0;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const handshake = setTimeout(() => rejectReady(new Error('The Meet extension did not respond. Refresh Vinxa and Google Meet, then try again.')), 3000);
  const showUnknown = () => {
    update('unknown', 0);
    onParticipants([], 0);
  };

  function onMessage(event) {
    if (event.source !== window || event.origin !== location.origin ||
        event.data?.service !== service || event.data.id !== id) return;
    const { type, state, observedAt } = event.data;
    if (type === 'lost') {
      clearTimeout(expire);
      showUnknown();
      return;
    }
    if (type !== 'state' || !['unmuted', 'muted', 'unknown'].includes(state) ||
        !Number.isFinite(observedAt) || observedAt < lastObserved || observedAt > Date.now()) return;
    if (track.getCaptureHandle()?.handle !== captured.handle) {
      showUnknown();
      return;
    }
    const until = observedAt + leaseMs;
    if (until <= Date.now()) return;
    clearTimeout(handshake);
    resolveReady();
    lastObserved = observedAt;
    clearTimeout(expire);
    update(state, state === 'unmuted' ? until : 0);
    const participants = Array.isArray(event.data.participants) ? event.data.participants : [];
    onParticipants(participants, observedAt);
    expire = setTimeout(showUnknown, Math.max(0, until - Date.now()));
  }

  function onHandleChange() {
    if (track.getCaptureHandle()?.handle === captured.handle) return;
    clearTimeout(expire);
    showUnknown();
  }

  window.addEventListener('message', onMessage);
  track.addEventListener('capturehandlechange', onHandleChange);
  request('watch');
  return {
    ready,
    close() {
      clearTimeout(handshake);
      clearTimeout(expire);
      window.removeEventListener('message', onMessage);
      track.removeEventListener('capturehandlechange', onHandleChange);
      request('close');
    },
  };
}
