export function formatTime(seconds = 0) {
  const n = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return [...(n >= 3600 ? [Math.floor(n / 3600)] : []), Math.floor(n / 60) % 60, n % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

export function activeLines(lines, time, duration) {
  return lines.map((line, index) => {
    const end = Number.isFinite(line.end) ? line.end : lines[index + 1]?.start ?? Math.min(duration, line.start + 8);
    return time >= line.start && time < end;
  });
}

export function waveformBars(peaks, count = 180) {
  if (!peaks.length) return [];
  const size = Math.min(count, peaks.length);
  return Array.from({ length: size }, (_, i) => {
    let max = 0;
    for (let n = Math.floor(i * peaks.length / size); n < Math.floor((i + 1) * peaks.length / size); n++) max = Math.max(max, peaks[n]);
    return max;
  });
}
