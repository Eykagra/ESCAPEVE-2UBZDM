import { detectMic } from './mic-detector.js';

self.onmessage = ({ data }) => {
  const { id, width, height, buffer, observedAt } = data;
  try {
    const result = detectMic({ width, height, data: new Uint8ClampedArray(buffer) });
    // No pixels or debug candidates cross back to the application.
    self.postMessage({ id, observedAt, state: result.state, confidence: result.confidence });
  } catch {
    self.postMessage({ id, observedAt, state: 'unknown', confidence: 0 });
  }
};
