export const splitWords = text => String(text).match(/\S+/gu) || [];
const key = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

export function timedWords(text, start, end, approximate = true) {
  const words = splitWords(text);
  const span = Math.max(0, end - start);
  return words.map((text, i) => ({ text, start: start + span * i / words.length,
    end: start + span * (i + 1) / words.length, approximate }));
}

export function validWords(text, words, start, end) {
  if (!Array.isArray(words) || words.length > 4000 || words.map(word => word?.text).join(' ') !== splitWords(text).join(' ')) return [];
  let previous = start;
  const valid = words.every(word => typeof word.text === 'string' && Number.isFinite(word.start) && Number.isFinite(word.end) &&
    word.start >= start - .02 && word.start >= previous - .02 && word.end >= word.start && word.end <= end + .02 &&
    (previous = word.start) >= 0);
  return valid ? words.map(({ text, start, end, approximate }) => ({ text, start, end, ...(approximate ? { approximate: true } : {}) })) : [];
}

// Banded edit alignment retains actual speech timestamps for matching words.
// Changed/inserted words are explicitly approximate, never presented as forced alignment.
export function alignWords(original, text) {
  const target = splitWords(text), n = original.length, m = target.length;
  if (!n || !m || Math.max(n, m) > 30000 || Math.abs(n - m) > 400) throw new Error('The new transcript could not be safely aligned. The existing transcript was kept.');
  const band = Math.min(400, Math.max(60, Math.abs(n - m) + 40)), width = band * 2 + 1;
  const oldKeys = original.map(word => key(word.text)), newKeys = target.map(key);
  const directions = [];
  let previous = new Float64Array(width).fill(Infinity);
  for (let i = 0; i <= n; i++) {
    const current = new Float64Array(width).fill(Infinity);
    const direction = new Uint8Array(width);
    for (let j = Math.max(0, i - band); j <= Math.min(m, i + band); j++) {
      const at = j - i + band;
      if (!i) { current[at] = j; direction[at] = 2; continue; }
      if (!j) { current[at] = i; direction[at] = 1; continue; }
      const diagonal = previous[at] + (oldKeys[i - 1] === newKeys[j - 1] ? 0 : 1);
      const remove = (previous[at + 1] ?? Infinity) + 1;
      const insert = (current[at - 1] ?? Infinity) + 1;
      current[at] = Math.min(diagonal, remove, insert);
      direction[at] = current[at] === diagonal ? 0 : current[at] === remove ? 1 : 2;
    }
    directions.push(direction); previous = current;
  }
  const cost = previous[m - n + band];
  if (!Number.isFinite(cost) || cost > Math.max(n, m) * .6) throw new Error('The new transcript differs too much to preserve speaker and time references. The existing transcript was kept.');
  const mapped = [];
  let i = n, j = m;
  while (i || j) {
    const direction = directions[i][j - i + band];
    if (direction === 0) {
      mapped.push({ ...original[i - 1], text: target[j - 1],
        approximate: original[i - 1].approximate || oldKeys[i - 1] !== newKeys[j - 1] });
      i--; j--;
    } else if (direction === 1) i--;
    else { mapped.push({ text: target[j - 1] }); j--; }
  }
  mapped.reverse();
  for (let at = 0; at < mapped.length;) {
    if (Number.isFinite(mapped[at].start)) { at++; continue; }
    const from = at;
    while (at < mapped.length && !Number.isFinite(mapped[at].start)) at++;
    const left = mapped[from - 1], right = mapped[at];
    const anchor = left || right;
    if (!anchor) throw new Error('No audio timing anchors were found.');
    const start = left?.end ?? right.start;
    const end = right && right.lineIndex === anchor.lineIndex ? Math.max(start, right.start) : start;
    for (let k = from; k < at; k++) Object.assign(mapped[k], { lineIndex: anchor.lineIndex,
      start: start + (end - start) * (k - from) / (at - from),
      end: start + (end - start) * (k - from + 1) / (at - from), approximate: true });
  }
  return mapped;
}
