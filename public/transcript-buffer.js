// Provider-final and punctuation can both arrive mid-thought. Keep continuous
// speech in channel-local blocks; interim words extend the same visible block.
import { timedWords } from './transcript-words.js';
const byTime = (a, b) => a.start - b.start;
const turnPause = 3;
const sentenceEnded = text => /[.!?।]["'”’)]*$/.test(text);

function append(rows, groups, cutoff, provisional = false) {
  for (const group of groups) {
    const tokens = group.tokens || [group];
    for (const token of tokens) {
      if (!token.text || token.end <= cutoff + .001) continue;
      const words = timedWords(token.text, token.start, token.end, /\s/.test(token.text));
      const last = rows.at(-1);
      const gap = token.start - (last?.end ?? token.start);
      // Prefer sentence boundaries only when a long block needs a paragraph
      // break. A provider-inserted period alone must not split a short thought.
      const paragraphBreak = last && last.text.length >= 800 && sentenceEnded(last.text);
      if (last && last.speaker === group.speaker && gap <= turnPause &&
          !paragraphBreak && last.text.length + token.text.length < 3500) {
        last.text += ' ' + token.text;
        last.end = token.end;
        last.words.push(...words);
        last.provisional ||= provisional;
      } else {
        const { tokens: ignored, ...identity } = group;
        rows.push({ ...identity, text: token.text, start: token.start, end: token.end, words, provisional });
      }
    }
  }
}

export class TranscriptBuffer {
  channels = new Map();

  accept(channel, groups, final) {
    let state = this.channels.get(channel);
    if (!state) this.channels.set(channel, state = { rows: [], partial: [], cutoff: -Infinity });
    if (final) {
      append(state.rows, groups, state.cutoff);
      for (const group of groups) state.cutoff = Math.max(state.cutoff, group.end);
      // Retain any newer interim tail; stale words are filtered by audio time.
    } else {
      state.partial = groups;
    }
  }

  snapshot() {
    const lines = [], partial = [];
    for (const state of this.channels.values()) {
      const rows = state.rows.map(row => ({ ...row, words: [...row.words] }));
      append(rows, state.partial, state.cutoff, true);
      for (const { provisional, ...row } of rows) (provisional ? partial : lines).push(row);
    }
    return { lines: lines.sort(byTime), partial: partial.sort(byTime) };
  }

  finish() {
    const { lines, partial } = this.snapshot();
    return [...lines, ...partial].sort(byTime);
  }
}
