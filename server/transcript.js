import { createHash } from 'node:crypto';
import { alignWords, timedWords, validWords } from '../public/transcript-words.js';

export const transcriptFingerprint = meeting => createHash('sha256').update(JSON.stringify([meeting.lines, meeting.names])).digest('hex');
export const conflict = message => Object.assign(new Error(message), { status: 409 });

export function wordsForLine(meeting, index) {
  const line = meeting.lines[index];
  const end = line.end ?? Math.max(line.start, meeting.lines[index + 1]?.start ?? meeting.duration ?? line.start);
  return validWords(line.text, line.words, line.start, end).length ? line.words : timedWords(line.text, line.start, end);
}

export function refineTranscript(meeting, text) {
  if (!meeting.lines.length) {
    const lines = [];
    for (const word of timedWords(text, 0, meeting.duration)) {
      const last = lines.at(-1);
      if (last && last.text.length + word.text.length < 3500) {
        last.text += ' ' + word.text; last.end = word.end; last.words.push(word);
      } else lines.push({ speaker: 'unknown', text: word.text, start: word.start, end: word.end, words: [word] });
    }
    return { ...meeting, lines, notesStale: true };
  }
  const original = meeting.lines.flatMap((line, lineIndex) => wordsForLine(meeting, lineIndex).map(word => ({ ...word, lineIndex })));
  const aligned = alignWords(original, text);
  const grouped = new Map();
  for (const { lineIndex, ...word } of aligned) {
    if (!grouped.has(lineIndex)) grouped.set(lineIndex, []);
    grouped.get(lineIndex).push(word);
  }
  let retained = 0;
  const lines = meeting.lines.map((line, lineIndex) => {
    const words = grouped.get(lineIndex) || [];
    if (!words.length) { retained++; return line; }
    return { ...line, text: words.map(word => word.text).join(' '), words,
      start: Math.min(line.start, words[0].start), end: Math.max(line.end ?? line.start, words.at(-1).end) };
  });
  return { ...meeting, lines, notesStale: true, refinementRetainedLines: retained };
}

export function editTranscript(meeting, { lineIndex, text, expectedText }) {
  if (!Number.isInteger(lineIndex) || !meeting.lines[lineIndex] || typeof text !== 'string' || !text.trim() || text.trim().length > 4000) {
    throw Object.assign(new Error('Choose a transcript block and enter between 1 and 4,000 characters.'), { status: 400 });
  }
  const line = meeting.lines[lineIndex];
  if (expectedText !== line.text) throw conflict('This transcript changed. Reload it before editing.');
  const next = text.trim().replace(/\s+/g, ' ');
  let words;
  try { words = alignWords(wordsForLine(meeting, lineIndex), next); }
  catch { words = timedWords(next, line.start, line.end ?? Math.max(line.start, meeting.lines[lineIndex + 1]?.start ?? meeting.duration)); }
  return { ...meeting, notesStale: true, lines: meeting.lines.map((row, index) => index === lineIndex ? { ...row, text: next, words } : row) };
}

export function editAction(meeting, body) {
  const actions = meeting.notes?.actions || [];
  const action = typeof body.actionId === 'string' ? actions.find(action => action.id === body.actionId) :
    Number.isInteger(body.actionIndex) && body.actionIndex >= 0 ? actions[body.actionIndex] : null;
  if (!action) throw Object.assign(new Error('This action item is unavailable.'), { status: 404 });
  const patch = body.action;
  if (!patch || typeof patch.text !== 'string' || !patch.text.trim() || patch.text.trim().length > 1000 ||
      typeof patch.owner !== 'string' || patch.owner.length > 70 || typeof patch.due !== 'string' || patch.due.length > 120) {
    throw Object.assign(new Error('Provide a task, an owner up to 70 characters, and a deadline up to 120 characters.'), { status: 400 });
  }
  if (body.expectedAction && JSON.stringify([action.text, action.owner, action.due || '']) !== JSON.stringify(body.expectedAction)) throw conflict('This action item changed. Reload it before editing.');
  const ownerText = patch.owner.trim();
  const matches = Object.entries(meeting.names || {}).filter(([, name]) => name.toLowerCase() === ownerText.toLowerCase());
  const owner = matches.length === 1 ? matches[0][0] : ownerText;
  action.generatedText ??= action.text;
  Object.assign(action, { text: patch.text.trim(), owner, due: patch.due.trim(), edited: true });
  return action;
}

export function preserveEditedActions(notes, previous = []) {
  const edited = previous.filter(action => action.edited);
  const sourceKey = action => [...(action.sourceLines || [])].sort((a, b) => a - b).join(',');
  return [...notes.actions.filter(action => !edited.some(old => old.id === action.id ||
    (sourceKey(old) && sourceKey(old) === sourceKey(action) && old.generatedText?.toLowerCase() === action.text.toLowerCase()))), ...edited];
}
