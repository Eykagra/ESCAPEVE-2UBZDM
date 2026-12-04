(() => {
  if (location.pathname !== '/' ||
      !['http://localhost:3000', 'http://127.0.0.1:3000'].includes(location.origin)) return;
  let active;
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.service !== 'vinxa-meet-mic') return;
    const { type, id, handle } = event.data;
    if (type === 'close' && active?.id === id) {
      const connection = active;
      active = null;
      connection.port.disconnect();
      return;
    }
    if (type !== 'watch' || typeof id !== 'string' || !/^[\da-f-]{36}$/.test(id) ||
        typeof handle !== 'string' || !/^vinxa-meet-[\da-f-]{36}$/.test(handle)) return;
    active?.port.disconnect();
    const port = chrome.runtime.connect({ name: 'vinxa-recorder' });
    const connection = { id, port };
    active = connection;
    port.onMessage.addListener(message => {
      if (active !== connection || message?.type !== 'state') return;
      window.postMessage({
        service: 'vinxa-meet-mic', type: 'state', id, state: message.state,
        participants: message.participants, observedAt: message.observedAt,
      }, location.origin);
    });
    port.onDisconnect.addListener(() => {
      if (active !== connection) return;
      active = null;
      window.postMessage({ service: 'vinxa-meet-mic', type: 'lost', id }, location.origin);
    });
    port.postMessage({ type: 'watch', handle });
  });
})();
