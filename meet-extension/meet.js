(() => {
  if (!/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(location.pathname)) return;
  const media = navigator.mediaDevices;
  if (!media?.setCaptureHandleConfig) return;
  const handle = 'vinxa-meet-' + crypto.randomUUID();
  try {
    media.setCaptureHandleConfig({
      handle, exposeOrigin: true,
      permittedOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'],
    });
  } catch {
    return;
  }
  let port;
  let previous;
  function publish(heartbeat = false) {
    // These labels describe the signed-in attendee's controls in English Meet.
    const state = readMeetState(document.querySelectorAll('button[aria-label], [role="button"][aria-label]'));
    const participants = readMeetParticipants(document);
    const snapshot = JSON.stringify({ state, participants });
    if (!port || (!heartbeat && snapshot === previous)) return;
    previous = snapshot;
    try {
      port.postMessage({ type: 'state', handle, state, participants, observedAt: Date.now() });
    } catch {
      port = null;
    }
  }
  function connect() {
    try {
      port = chrome.runtime.connect({ name: 'meet-source' });
      port.onDisconnect.addListener(() => { port = null; previous = undefined; });
      publish(true);
    } catch {
      port = null;
    }
  }
  connect();
  const observer = new MutationObserver(() => publish());
  observer.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['aria-label', 'data-is-muted', 'disabled', 'aria-disabled', 'data-participant-id'],
  });
  // Sample the audio meter as well as observing the microphone button.
  const heartbeat = setInterval(() => port ? publish(true) : connect(), 250);
  window.addEventListener('pagehide', () => {
    clearInterval(heartbeat);
    observer.disconnect();
    port?.disconnect();
  }, { once: true });
})();
