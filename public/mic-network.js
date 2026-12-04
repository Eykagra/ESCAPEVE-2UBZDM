import model from './models/meet-mic-model.js';

// Small CPU CNN. Channels-first tensors match the PyTorch export exactly.
const layers = model.layers.map(layer => ({ ...layer,
  weights: Float32Array.from(layer.weights), bias: Float32Array.from(layer.bias) }));
export const MIC_MODEL_SIZE = model.size;
export const MIC_CLASSES = model.classes;

export function micLogits(rgb) {
  let size = model.size;
  if (rgb.length !== size * size * 3) throw new Error('Invalid mic classifier input.');
  let input = new Float32Array(rgb.length);
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) input[c * size * size + p] = rgb[p * 3 + c] / 255;
  for (const layer of layers) {
    if (layer.type === 'linear') {
      const output = new Float32Array(layer.output);
      for (let o = 0; o < layer.output; o++) {
        let value = layer.bias[o];
        for (let i = 0; i < layer.input; i++) value += layer.weights[o * layer.input + i] * input[i];
        output[o] = value;
      }
      return output;
    }
    // Convolution + ReLU + 2x2 max-pooling, without allocating full activations.
    const nextSize = size / 2;
    const output = new Float32Array(layer.output * nextSize * nextSize);
    for (let o = 0; o < layer.output; o++) for (let py = 0; py < nextSize; py++) for (let px = 0; px < nextSize; px++) {
      let maximum = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const x = px * 2 + dx, y = py * 2 + dy;
        let value = layer.bias[o];
        for (let c = 0; c < layer.input; c++) for (let ky = 0; ky < 3; ky++) {
          const iy = y + ky - 1;
          if (iy < 0 || iy >= size) continue;
          for (let kx = 0; kx < 3; kx++) {
            const ix = x + kx - 1;
            if (ix >= 0 && ix < size) value += input[c * size * size + iy * size + ix] *
              layer.weights[((o * layer.input + c) * 3 + ky) * 3 + kx];
          }
        }
        maximum = Math.max(maximum, value);
      }
      output[o * nextSize * nextSize + py * nextSize + px] = maximum;
    }
    input = output;
    size = nextSize;
  }
  throw new Error('Invalid mic classifier model.');
}

export function classifyMicButton(rgb) {
  const logits = micLogits(rgb);
  const peak = Math.max(...logits);
  const exps = Array.from(logits, value => Math.exp(value - peak));
  const total = exps.reduce((sum, value) => sum + value, 0);
  const scores = exps.map(value => value / total);
  const index = scores.indexOf(Math.max(...scores));
  return { label: model.classes[index], confidence: scores[index], scores };
}
