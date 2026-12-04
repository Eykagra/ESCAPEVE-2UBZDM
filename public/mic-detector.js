import { classifyMicButton, MIC_MODEL_SIZE } from './mic-network.js';

// Propose flat button backgrounds; the trained network recognizes their icons.
export function buttonRegions({ data, width, height }) {
  const labels = new Uint8Array(width * height);
  for (let p = 0; p < labels.length; p++) {
    const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
    if (r > 140 && g > 110 && Math.abs(g - b) < 40 && r >= g - 5) labels[p] = 2;
    else if (r > 130 && g < 115 && r > g * 1.6 && b < 130) labels[p] = 3;
    else if (Math.min(r, g, b) >= 39 && Math.max(r, g, b) <= 125 && Math.max(r, g, b) - Math.min(r, g, b) < 30) labels[p] = 1;
  }
  const queue = new Int32Array(labels.length);
  const regions = [];
  for (let p = 0; p < labels.length; p++) {
    const label = labels[p];
    if (!label) continue;
    labels[p] = 0;
    let read = 0, write = 1, minX = width, minY = height, maxX = 0, maxY = 0;
    queue[0] = p;
    while (read < write) {
      const at = queue[read++], x = at % width, y = Math.floor(at / width);
      minX = Math.min(x, minX); maxX = Math.max(x, maxX);
      minY = Math.min(y, minY); maxY = Math.max(y, maxY);
      const neighbors = [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, y > 0 ? at - width : -1, y + 1 < height ? at + width : -1];
      for (const next of neighbors) if (next >= 0 && labels[next] === label) { labels[next] = 0; queue[write++] = next; }
    }
    const w = maxX - minX + 1, h = maxY - minY + 1;
    if (h < 16 || h > 110 || w < h * .65 || w > h * 4 || write / (w * h) < .35 || minY === 0) continue;
    const centers = w > h * 1.3 ? [minX + h / 2, maxX + 1 - h / 2, (minX + maxX + 1) / 2] : [(minX + maxX + 1) / 2];
    for (const cx of centers) regions.push({ x: cx - h / 2, y: minY, width: h, height: h });
  }
  return regions.slice(0, 64);
}

export function sampleButton(frame, rect) {
  const n = MIC_MODEL_SIZE, pixels = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const sx = rect.x + (x + .5) * rect.width / n - .5;
    const sy = rect.y + (y + .5) * rect.height / n - .5;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    for (let c = 0; c < 3; c++) {
      let value = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const xx = Math.max(0, Math.min(frame.width - 1, x0 + dx));
        const yy = Math.max(0, Math.min(frame.height - 1, y0 + dy));
        value += frame.data[(yy * frame.width + xx) * 4 + c] * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      }
      pixels[(y * n + x) * 3 + c] = Math.round(value);
    }
  }
  return pixels;
}

const center = rect => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
export function detectMic(frame) {
  const candidates = buttonRegions(frame).map(rect => ({ ...rect, ...classifyMicButton(sampleButton(frame, rect)) }));
  const confident = candidates.filter(candidate => candidate.confidence >= .985 && candidate.label !== 'other');
  const mics = confident.filter(candidate => ['muted', 'unmuted'].includes(candidate.label));
  const cameras = confident.filter(candidate => candidate.label === 'camera');
  const leaves = confident.filter(candidate => candidate.label === 'leave');
  const matches = mics.filter(mic => {
    const m = center(mic), d = mic.height;
    return cameras.some(camera => {
      const c = center(camera);
      return Math.abs(c.y - m.y) < d * .35 && c.x - m.x > d * .9 && c.x - m.x < d * 4 &&
        Math.abs(camera.height - d) < d * .3 && leaves.some(leave => {
          const l = center(leave);
          return Math.abs(l.y - m.y) < d * .35 && l.x - c.x > d * 2 && l.x - c.x < d * 16 &&
            Math.abs(leave.height - d) < d * .3;
        });
    });
  });
  // Overlapping proposals for the same split button are one detection.
  const unique = [];
  for (const match of matches) {
    if (!unique.some(previous => Math.abs(center(previous).x - center(match).x) < match.width * .4 &&
        Math.abs(center(previous).y - center(match).y) < match.height * .4 && previous.label === match.label)) unique.push(match);
  }
  return unique.length === 1
    ? { state: unique[0].label, confidence: unique[0].confidence, region: unique[0], candidates }
    : { state: 'unknown', confidence: 0, candidates };
}
