// Analyse the captured stream without connecting it to the speakers.
export function createAudioMeter(context, stream) {
  if (!context?.createAnalyser) return null;
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const input = context.createMediaStreamSource(stream);
  input.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const peaks = [];
  let started;
  let timer;
  const read = () => {
    if (context.state !== 'running') return null;
    analyser.getFloatTimeDomainData(samples);
    return samples;
  };
  const sample = () => {
    const data = read();
    if (!data) return;
    const bucket = Math.min(7199, Math.floor((performance.now() - started) / 500));
    while (peaks.length <= bucket) peaks.push(0);
    let peak = 0;
    for (const value of data) peak = Math.max(peak, Math.abs(value));
    peaks[bucket] = Math.max(peaks[bucket], Math.min(1, peak));
  };
  return {
    read,
    start() { started = performance.now(); sample(); timer = setInterval(sample, 50); },
    stop() { if (started !== undefined) sample(); clearInterval(timer); input.disconnect(); analyser.disconnect(); },
    waveform() { return peaks.map(value => Math.round(value * 1000) / 1000); },
  };
}
