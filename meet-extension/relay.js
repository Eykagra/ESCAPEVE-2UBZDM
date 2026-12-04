const origins = new Set(['http://localhost:3000', 'http://127.0.0.1:3000']);
const sources = new Map();
const watchers = new Map();
const validHandle = handle => typeof handle === 'string' && /^vinxa-meet-[\da-f-]{36}$/.test(handle);

function notify(handle, payload) {
  for (const watcher of watchers.get(handle) || []) watcher.postMessage(payload);
}

chrome.runtime.onConnect.addListener(port => {
  const url = new URL(port.sender?.url || 'about:blank');
  if (port.sender?.frameId !== 0) return;
  if (port.name === 'meet-source' && url.origin === 'https://meet.google.com' &&
      /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname)) {
    let ownedHandle;
    port.onMessage.addListener(message => {
      const { handle, state, observedAt } = message || {};
      if (message?.type !== 'state' || !validHandle(handle) || (ownedHandle && handle !== ownedHandle) ||
          !['muted', 'unmuted', 'unknown'].includes(state) || !Number.isFinite(observedAt)) return;
      const existing = sources.get(handle);
      if (existing && existing.port !== port) return;
      ownedHandle = handle;
      const participants = Array.isArray(message.participants) ? message.participants.slice(0, 100)
        .filter(item => item && typeof item.id === 'string' && typeof item.name === 'string')
        .map(item => ({
          id: item.id.slice(0, 200), name: item.name.trim().slice(0, 70),
          self: item.self === true, speaking: item.speaking === true,
        })) : [];
      const payload = { type: 'state', state, observedAt, participants };
      sources.set(handle, { port, payload });
      notify(handle, payload);
    });
    port.onDisconnect.addListener(() => {
      if (!ownedHandle) return;
      sources.delete(ownedHandle);
      notify(ownedHandle, { type: 'state', state: 'unknown', observedAt: Date.now() });
    });
    return;
  }
  if (port.name !== 'vinxa-recorder' || !origins.has(url.origin) || url.pathname !== '/') return;
  let handle;
  port.onMessage.addListener(message => {
    if (handle || message?.type !== 'watch' || !validHandle(message.handle)) return;
    handle = message.handle;
    if (!watchers.has(handle)) watchers.set(handle, new Set());
    watchers.get(handle).add(port);
    const source = sources.get(handle);
    if (source) port.postMessage(source.payload);
  });
  port.onDisconnect.addListener(() => {
    const group = watchers.get(handle);
    group?.delete(port);
    if (group && !group.size) watchers.delete(handle);
  });
});
