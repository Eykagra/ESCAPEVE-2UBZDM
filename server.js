import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canRenameSpeaker, normalizeSpeaker } from './public/speakers.js';
import { normalizeSpeakerDiagnostics } from './server/speaker-diagnostics.js';
import { createAI } from './server/ai.js';
import { generateNotes, normalizeActions } from './server/notes.js';
import { createRAG } from './server/rag.js';
import { validWords } from './public/transcript-words.js';
import { transcriptFingerprint, refineTranscript, editTranscript, editAction, preserveEditedActions } from './server/transcript.js';
import { transcriptionAudio } from './server/audio-refinement.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const accessCode = process.env.VINXA_ACCESS_CODE;
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !accessCode) {
  throw new Error('Set VINXA_ACCESS_CODE before binding Vinxa to a network interface.');
}
const dataDir = resolve(process.env.VINXA_DATA_DIR || 'data');
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'vinxa.sqlite'));
db.exec(`
  PRAGMA secure_delete = ON;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS meeting (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL,
    share TEXT UNIQUE
  );
  CREATE INDEX IF NOT EXISTS meeting_owner ON meeting(owner);
  CREATE TABLE IF NOT EXISTS recording (
    id TEXT PRIMARY KEY REFERENCES meeting(id) ON DELETE CASCADE,
    audio BLOB NOT NULL
  );
`);
const ai = createAI();
const rag = createRAG(db, ai);
const activeChats = new Set();
const activeRefinements = new Set();

const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/dist/app.js', 'dist/app.js', 'text/javascript; charset=utf-8'],
  ['/record.js', 'record.js', 'text/javascript; charset=utf-8'],
  ['/transcript-buffer.js', 'transcript-buffer.js', 'text/javascript; charset=utf-8'],
  ['/transcript-words.js', 'transcript-words.js', 'text/javascript; charset=utf-8'],
  ['/audio-meter.js', 'audio-meter.js', 'text/javascript; charset=utf-8'],
  ['/meeting-audio.js', 'meeting-audio.js', 'text/javascript; charset=utf-8'],
  ['/meet-mic.js', 'meet-mic.js', 'text/javascript; charset=utf-8'],
  ['/visual-mic.js', 'visual-mic.js', 'text/javascript; charset=utf-8'],
  ['/mic-worker.js', 'mic-worker.js', 'text/javascript; charset=utf-8'],
  ['/mic-detector.js', 'mic-detector.js', 'text/javascript; charset=utf-8'],
  ['/mic-network.js', 'mic-network.js', 'text/javascript; charset=utf-8'],
  ['/models/meet-mic-model.js', 'models/meet-mic-model.js', 'text/javascript; charset=utf-8'],
  ['/meet-speakers.js', 'meet-speakers.js', 'text/javascript; charset=utf-8'],
  ['/speakers.js', 'speakers.js', 'text/javascript; charset=utf-8'],
].map(async ([route, file, type]) => [route, { type, file: new URL('./public/' + file, import.meta.url) }])));
const randomToken = () => randomBytes(24).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
const shareRoute = /^\/share\/([\w-]{32})$/;
const meetingRoute = /^\/api\/meetings\/([0-9a-f-]{36})(?:\/(share|audio|notes|refine))?$/;
const tokenRequests = new Map();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function collect(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      fail(413, 'This recording is too large to save.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const raw = await collect(req, 2_000_000);
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'Invalid meeting data.');
  }
}

function getOwner(req, res) {
  const existing = /(?:^|;\s*)vinxa=([\w-]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const owner = existing || randomToken();
  const secure = req.socket.encrypted || (accessCode && req.headers['x-forwarded-proto'] === 'https');
  if (!existing) {
    res.setHeader('Set-Cookie', `vinxa=${owner}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure ? '; Secure' : ''}`);
  }
  return digest(owner).toString('hex');
}

const clean = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const safeNumber = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(value, max)) : 0;

function normalizeMeeting(body) {
  if (!body || !['microphone', 'tab', 'combined'].includes(body.source) || !Array.isArray(body.lines)) {
    fail(400, 'Choose an audio source and provide a transcript.');
  }
  const combined = body.source === 'combined';
  const personalMic = combined && body.personalMic === true;
  const hostName = personalMic ? clean(body.hostName, 70) : '';
  const lines = body.lines.slice(0, 5000).map(line => ({
    text: clean(line?.text, 4000),
    speaker: normalizeSpeaker(line?.speaker, combined, personalMic),
    start: safeNumber(line?.start, 86400),
    words: validWords(clean(line?.text, 4000), line?.words, safeNumber(line?.start, 86400),
      Number.isFinite(line?.end) ? safeNumber(line.end, 86400) : safeNumber(body.duration, 86400)),
    ...(Number.isFinite(line?.end) && line.end >= line.start ? { end: safeNumber(line.end, 86400) } : {}),
    ...(combined && /^p\d{1,5}$/.test(line?.speaker) && /^r\d{1,5}$/.test(line?.originalSpeaker)
      ? { originalSpeaker: line.originalSpeaker } : {}),
  })).filter(line => line.text).sort((a, b) => a.start - b.start);
  const validSpeakers = new Set(lines.map(line => line.speaker));
  const names = combined && body.names && typeof body.names === 'object'
    ? Object.fromEntries(Object.entries(body.names)
      .filter(([speaker, name]) => validSpeakers.has(speaker) && canRenameSpeaker(speaker) && clean(name, 70))
      .map(([speaker, name]) => [speaker, clean(name, 70)])) : {};
  if (hostName) names.host = hostName;
  const identities = combined && body.identities && typeof body.identities === 'object'
    ? Object.fromEntries(Object.entries(body.identities)
      .filter(([speaker, identity]) => validSpeakers.has(speaker) && canRenameSpeaker(speaker) &&
        clean(identity?.participantId, 200) && clean(identity?.name, 70))
      .map(([speaker, identity]) => [speaker, {
        participantId: clean(identity.participantId, 200), name: clean(identity.name, 70),
      }])) : {};
  return {
    id: randomUUID(), title: clean(body.title, 120) || 'Untitled meeting',
    source: body.source, date: new Date().toISOString(), duration: safeNumber(body.duration, 3600),
    lines, names, identities, notes: null,
    speakerDiagnostics: normalizeSpeakerDiagnostics(body.speakerDiagnostics),
    waveform: Array.isArray(body.waveform)
      ? body.waveform.slice(0, 7200).map(value => safeNumber(value, 1)) : [],
    latency: !Number.isFinite(body.latency) ? null : safeNumber(body.latency, 60),
  };
}

const owned = db.prepare('SELECT content, share FROM meeting WHERE id = ? AND owner = ?');
const writeMeeting = db.prepare('UPDATE meeting SET content = ? WHERE id = ? AND owner = ?');
const withAudio = db.prepare('SELECT 1 FROM recording WHERE id = ?');

async function handle(req, res) {
  const { pathname } = new URL(req.url, 'http://vinxa.local');
  const { method } = req;
  const share = shareRoute.exec(pathname);
  const sharedApi = /^\/api\/shared\/([\w-]{32})$/.exec(pathname);
  const asset = assets.get(share ? '/' : pathname);
  if (accessCode && !share && !sharedApi && (!asset || pathname === '/')) {
    const expected = 'Basic ' + Buffer.from('vinxa:' + accessCode).toString('base64');
    if (!timingSafeEqual(digest(expected), digest(req.headers.authorization || ''))) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Vinxa workspace"');
      return send(res, 401, { error: 'Workspace sign-in required.' });
    }
  }
  if (method === 'GET' && asset) {
    if (pathname === '/') getOwner(req, res);
    const body = await readFile(asset.file);
    res.writeHead(200, { 'Content-Type': asset.type });
    return res.end(body);
  }
  if (method === 'GET' && sharedApi) {
    const row = db.prepare('SELECT content FROM meeting WHERE share = ?').get(sharedApi[1]);
    if (!row) fail(404, 'This meeting link is unavailable.');
    const { speakerDiagnostics, originalTranscript, accuracy, ...sharedMeeting } = JSON.parse(row.content);
    return send(res, 200, sharedMeeting);
  }
  if (!pathname.startsWith('/api/')) fail(404, 'Page not found.');
  if (!['GET', 'HEAD'].includes(method) && req.headers['sec-fetch-site'] &&
      req.headers['sec-fetch-site'] !== 'same-origin') fail(403, 'The request must come from this workspace.');
  const owner = getOwner(req, res);
  if (pathname === '/api/config' && method === 'GET') {
    return send(res, 200, { speech: Boolean(process.env.DEEPGRAM_API_KEY), ai: Boolean(process.env.OPENAI_API_KEY) });
  }
  if (pathname === '/api/speech-token' && method === 'POST') {
    if (!process.env.DEEPGRAM_API_KEY) fail(503, 'Live transcription is not configured.');
    const now = Date.now();
    for (const [key, time] of tokenRequests) if (now - time > 10_000) tokenRequests.delete(key);
    const key = req.socket.remoteAddress;
    if (tokenRequests.has(key)) fail(429, 'Please wait a few seconds before retrying.');
    tokenRequests.set(key, now);
    const result = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST', headers: {
        Authorization: 'Token ' + process.env.DEEPGRAM_API_KEY, 'Content-Type': 'application/json',
      }, body: '{}', signal: AbortSignal.timeout(12_000),
    }).catch(() => null);
    const token = result?.ok && (await result.json()).access_token;
    if (!token) fail(502, 'Could not connect to the speech service. Check the Deepgram key and network.');
    return send(res, 200, { token });
  }
  if (pathname === '/api/meetings' && method === 'GET') {
    const rows = db.prepare('SELECT content, share FROM meeting WHERE owner = ? ORDER BY rowid DESC').all(owner);
    return send(res, 200, rows.map(row => ({ ...JSON.parse(row.content), shared: Boolean(row.share) })));
  }
  if (pathname === '/api/meetings' && method === 'POST') {
    const meeting = normalizeMeeting(await readJson(req));
    db.prepare('INSERT INTO meeting (id, owner, content) VALUES (?, ?, ?)').run(meeting.id, owner, JSON.stringify(meeting));
    return send(res, 201, meeting);
  }
  if (pathname === '/api/chat' && method === 'POST') {
    const body = await readJson(req);
    if (activeChats.has(owner)) fail(409, 'An answer is already being prepared. Please wait.');
    activeChats.add(owner);
    try {
      return send(res, 200, await rag.ask(owner, body || {}));
    } catch (error) {
      fail(error.status || 502, error.message || 'Could not answer from your transcripts. Please retry.');
    } finally { activeChats.delete(owner); }
  }
  const match = meetingRoute.exec(pathname);
  if (!match) fail(404, 'Page not found.');
  const [, id, subroute] = match;
  const row = owned.get(id, owner);
  if (!row) fail(404, 'This meeting is unavailable.');
  const meeting = JSON.parse(row.content);
  const responseMeeting = updated => ({ ...updated, shared: Boolean(owned.get(id, owner)?.share), hasAudio: Boolean(withAudio.get(id)) });
  const invalidateIndex = () => db.prepare('DELETE FROM transcript_index WHERE meeting_id = ?').run(id);
  if (subroute === 'audio' && method === 'PUT') {
    if (meeting.source === 'practice' || req.headers['content-type']?.split(';')[0] !== 'audio/webm') fail(415, 'Audio must be WebM.');
    const audio = await collect(req, 96 * 1024 * 1024);
    if (!audio.length) fail(400, 'No audio to save.');
    if (!owned.get(id, owner)) fail(404, 'This meeting is unavailable.');
    db.prepare('INSERT OR REPLACE INTO recording (id, audio) VALUES (?, ?)').run(id, audio);
    return send(res, 200, { saved: true });
  }
  if (subroute === 'audio' && method === 'GET') {
    const audio = db.prepare('SELECT audio FROM recording WHERE id = ?').get(id)?.audio;
    if (!audio) fail(404, 'No audio is saved for this meeting.');
    const headers = { 'Content-Type': 'audio/webm', 'Accept-Ranges': 'bytes' };
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match?.[1] ? Number(match[1]) : Math.max(0, audio.length - Number(match?.[2]));
      const end = match?.[1] && match?.[2] ? Math.min(Number(match[2]), audio.length - 1) : audio.length - 1;
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= audio.length) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${audio.length}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${audio.length}` });
      return res.end(audio.subarray(start, end + 1));
    }
    res.writeHead(200, { ...headers, 'Content-Length': audio.length });
    return res.end(audio);
  }
  if (subroute === 'share' && method === 'POST') {
    const token = row.share || randomToken();
    db.prepare('UPDATE meeting SET share = ? WHERE id = ? AND owner = ?').run(token, id, owner);
    return send(res, 200, { path: '/share/' + token });
  }
  if (subroute === 'refine' && method === 'POST') {
    if (!ai.configured) fail(503, 'Add OPENAI_API_KEY and restart to enable the audio accuracy pass.');
    if (activeRefinements.has(id)) fail(409, 'An accuracy pass is already running for this meeting.');
    const audio = db.prepare('SELECT audio FROM recording WHERE id = ?').get(id)?.audio;
    if (!audio) fail(404, 'No saved audio is available for the accuracy pass.');
    const audioHash = createHash('sha256').update(audio).digest('hex');
    if (meeting.accuracy?.status === 'complete' && meeting.accuracy.audioHash === audioHash && meeting.accuracy.model === ai.transcriptionModel) return send(res, 200, responseMeeting(meeting));
    activeRefinements.add(id);
    const before = transcriptFingerprint(meeting);
    try {
      const prepared = await transcriptionAudio(audio);
      if (!owned.get(id, owner)) fail(404, 'This meeting is unavailable.');
      const text = await ai.transcribe(prepared.audio, prepared.type, prepared.filename);
      const latest = owned.get(id, owner);
      if (!latest) fail(404, 'This meeting is unavailable.');
      const current = JSON.parse(latest.content);
      const latestAudio = db.prepare('SELECT audio FROM recording WHERE id = ?').get(id)?.audio;
      if (transcriptFingerprint(current) !== before || !latestAudio || createHash('sha256').update(latestAudio).digest('hex') !== audioHash) fail(409, 'The transcript or audio changed during the accuracy pass. Your edits were kept.');
      const updated = refineTranscript(current, text);
      updated.originalTranscript ||= meeting.lines;
      updated.accuracy = { status: 'complete', model: ai.transcriptionModel, audioHash, completedAt: new Date().toISOString() };
      writeMeeting.run(JSON.stringify(updated), id, owner); invalidateIndex();
      return send(res, 200, responseMeeting(updated));
    } catch (error) {
      const latest = owned.get(id, owner);
      if (latest && !error.status) {
        const current = JSON.parse(latest.content);
        current.accuracy = { status: 'failed', message: 'The accuracy pass could not finish. Your existing transcript is saved.' };
        writeMeeting.run(JSON.stringify(current), id, owner);
      }
      fail(error.status || 502, error.message || 'The accuracy pass failed. Your existing transcript is saved.');
    } finally { activeRefinements.delete(id); }
  }
  if (subroute === 'share' && method === 'DELETE') {
    db.prepare('UPDATE meeting SET share = NULL WHERE id = ? AND owner = ?').run(id, owner);
    return send(res, 200, { revoked: true });
  }
  if (subroute === 'notes' && method === 'POST') {
    let notes;
    try {
      notes = await generateNotes(meeting, ai);
    } catch {
      fail(502, 'Could not generate AI notes. Your transcript is saved. Try again from this meeting.');
    }
    const latest = owned.get(id, owner);
    if (!latest) fail(404, 'This meeting is unavailable.');
    const latestMeeting = JSON.parse(latest.content);
    if (transcriptFingerprint(meeting) !== transcriptFingerprint(latestMeeting)) fail(409, 'The transcript changed while notes were generated. Refresh notes again.');
    notes.actions = normalizeActions(notes.actions, latestMeeting, latestMeeting.notes?.actions);
    notes.actions = preserveEditedActions(notes, latestMeeting.notes?.actions);
    const updated = { ...latestMeeting, notes, notesStale: false };
    writeMeeting.run(JSON.stringify(updated), id, owner);
    return send(res, 200, { ...updated, shared: Boolean(latest.share), hasAudio: Boolean(withAudio.get(id)) });
  }
  if (!subroute && method === 'PATCH') {
    const body = (await readJson(req)) || {};
    const { title, names, actionId, completed } = body;
    const latest = owned.get(id, owner);
    if (!latest) fail(404, 'This meeting is unavailable.');
    let updated = JSON.parse(latest.content);
    if (body.transcriptEdit) {
      updated.originalTranscript ||= updated.lines;
      updated = editTranscript(updated, body.transcriptEdit);
      invalidateIndex();
    }
    if (body.action) {
      const action = editAction(updated, body);
      action.id ||= randomUUID();
      if (typeof completed === 'boolean') action.completed = completed;
    } else if (actionId !== undefined) {
      if (typeof actionId !== 'string' || typeof completed !== 'boolean') fail(400, 'Provide an action ID and completion state.');
      const action = updated.notes?.actions?.find(item => item.id === actionId);
      if (!action) fail(404, 'This action item is unavailable.');
      action.completed = completed;
    }
    if (clean(title, 120)) updated.title = clean(title, 120);
    if (names && typeof names === 'object') {
      const validSpeakers = new Set(updated.lines.map(line => line.speaker));
      updated.names = Object.fromEntries(Object.entries(names)
        .filter(([speaker, name]) => canRenameSpeaker(speaker) && validSpeakers.has(speaker) && clean(name, 70))
        .map(([speaker, name]) => [speaker, clean(name, 70)]));
      invalidateIndex();
    }
    writeMeeting.run(JSON.stringify(updated), id, owner);
    return send(res, 200, { ...updated, shared: Boolean(latest.share), hasAudio: Boolean(withAudio.get(id)) });
  }
  if (!subroute && method === 'GET') {
    return send(res, 200, { ...meeting, shared: Boolean(row.share), hasAudio: Boolean(withAudio.get(id)) });
  }
  if (!subroute && method === 'DELETE') {
    db.prepare('DELETE FROM meeting WHERE id = ? AND owner = ?').run(id, owner);
    return send(res, 200, { deleted: true });
  }
  fail(405, 'Method not allowed.');
}

createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' wss://api.deepgram.com; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  handle(req, res).catch(error => {
    if (!error.status) console.error(error.message);
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : 'Something went wrong. Please try again.' });
  });
}).listen(port, host, () => console.log(`Vinxa Live is running at http://${host.includes(':') ? '[' + host + ']' : host}:${port}`));
