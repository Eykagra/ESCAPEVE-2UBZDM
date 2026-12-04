// Allow a low-motion capture delivering one new frame per second.
export const VISUAL_LEASE_MS = 1500;

export class VisualMicGate {
  lastAt = 0;
  candidateAt = 0;
  observe(state, at, now = Date.now()) {
    if (!Number.isFinite(at) || at <= this.lastAt || at > now || now - at >= VISUAL_LEASE_MS) {
      this.candidateAt = 0;
      return { state: 'unknown', until: 0 };
    }
    if (at - this.lastAt >= VISUAL_LEASE_MS) this.candidateAt = 0;
    this.lastAt = at;
    if (state !== 'unmuted') {
      this.candidateAt = 0;
      return { state: state === 'muted' ? 'muted' : 'unknown', until: 0 };
    }
    if (!this.candidateAt) this.candidateAt = at;
    return at - this.candidateAt >= 80
      ? { state: 'unmuted', until: at + VISUAL_LEASE_MS }
      : { state: 'unknown', until: 0 };
  }
}

export async function createVisualMic(track) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.className = 'visual-mic-source';
  video.setAttribute('aria-hidden', 'true');
  video.srcObject = new MediaStream([track]);
  document.body.append(video);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let worker;
  let closed = false;
  let frameId;
  let lastFrameAt = 0;
  let lastProcessedAt = 0;
  let pending = false;
  let requestId = 0;
  let epoch = 0;
  let requestEpoch = 0;
  let width = 0, height = 0;
  let listener = () => {};
  let gate = new VisualMicGate();
  let status = { state: 'unknown', until: 0, reason: 'Looking for the Meet microphone button…' };
  const publish = (state, until, reason = '') => {
    status = { state, until, reason };
    listener(status);
  };
  const unknown = reason => {
    epoch++;
    gate = new VisualMicGate();
    publish('unknown', 0, reason);
  };
  function frame(_now, metadata) {
    if (closed) return;
    const frameAge = Math.max(0, performance.now() - metadata.expectedDisplayTime);
    lastFrameAt = Date.now() - frameAge;
    if (video.videoWidth !== width || video.videoHeight !== height) {
      width = video.videoWidth; height = video.videoHeight;
      unknown('Finding the microphone in the current Meet layout…');
    }
    if (!pending && worker && lastFrameAt - lastProcessedAt >= 100 &&
        Date.now() - lastFrameAt < VISUAL_LEASE_MS && track.readyState === 'live' && !track.muted) {
      lastProcessedAt = lastFrameAt;
      try {
        const scale = Math.min(1, 960 / width);
        const scaledWidth = Math.round(width * scale), scaledHeight = Math.round(height * scale);
        const roiHeight = scaledHeight > 160 ? Math.min(200, Math.round(scaledHeight * .28)) : scaledHeight;
        canvas.width = scaledWidth; canvas.height = roiHeight;
        const sourceHeight = roiHeight / scale;
        context.drawImage(video, 0, height - sourceHeight, width, sourceHeight, 0, 0, scaledWidth, roiHeight);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        pending = true;
        requestEpoch = epoch;
        worker.postMessage({ id: ++requestId, width: canvas.width, height: canvas.height,
          buffer: pixels.data.buffer, observedAt: lastFrameAt }, [pixels.data.buffer]);
      } catch { unknown('Could not read the shared-tab image. Mic paused.'); }
    }
    frameId = video.requestVideoFrameCallback(frame);
  }
  const lost = () => unknown('Shared-tab video is unavailable.');
  track.addEventListener('mute', lost);
  track.addEventListener('ended', lost);
  const timer = setInterval(() => {
    if (closed) return;
    if (status.until && Date.now() >= status.until) unknown('Mic observations expired. Waiting for a fresh detection.');
    else if (lastFrameAt && Date.now() - lastFrameAt >= VISUAL_LEASE_MS && status.reason !== 'Shared-tab frames stopped arriving. Keep Meet visible.') {
      unknown('Shared-tab frames stopped arriving. Keep Meet visible.');
    }
  }, 100);
  const session = {
    get status() { return status; },
    subscribe(callback) { listener = callback; callback(status); return () => { if (listener === callback) listener = () => {}; }; },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      worker?.terminate();
      if (frameId !== undefined) video.cancelVideoFrameCallback(frameId);
      track.removeEventListener('mute', lost); track.removeEventListener('ended', lost);
      publish('unknown', 0, 'Visual detection stopped.');
      listener = () => {};
      video.pause(); video.srcObject = null; video.remove();
    },
  };
  try {
    if (!context || !video.requestVideoFrameCallback || !globalThis.Worker) throw new Error('Visual mic detection requires a recent desktop Chrome or Edge.');
    worker = new Worker('/mic-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (closed || data.id !== requestId) return;
      pending = false;
      if (requestEpoch !== epoch || track.readyState !== 'live' || track.muted) return;
      const result = gate.observe(data.state, data.observedAt);
      publish(result.state, result.until, result.state === 'unknown' ? 'Meet mic not confidently detected. Keep its bottom toolbar visible.' : '');
    };
    worker.onerror = event => {
      event.preventDefault();
      worker?.terminate(); worker = null;
      unknown('Mic detection model could not run. Restart the recording to retry.');
    };
    frameId = video.requestVideoFrameCallback(frame);
    let timeout;
    try {
      await Promise.race([video.play(), new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('The shared tab did not provide video. Try sharing it again.')), 8000);
      })]);
    } finally { clearTimeout(timeout); }
    return session;
  } catch (error) { session.close(); throw error; }
}
