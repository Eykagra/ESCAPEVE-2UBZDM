import { DatabaseSync } from 'node:sqlite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createAI } from '../server/ai.js';
import { generateNotes } from '../server/notes.js';
import { createRAG } from '../server/rag.js';

const output = 'exports/Launch Plan-ai-check.json';
try { await readFile(output); console.log('A completed check is already saved at ' + output); process.exit(0); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const source = new DatabaseSync('data/vinxa.sqlite', { readOnly: true });
const row = source.prepare('SELECT content FROM meeting WHERE id = ?').get('d76d2fed-dc19-4054-a77e-793be3240850') ||
  source.prepare("SELECT content FROM meeting WHERE json_extract(content, '$.title') = 'Launch Plan' ORDER BY rowid DESC LIMIT 1").get();
source.close();
if (!row) throw new Error('No saved Launch Plan transcript is available.');
const meeting = JSON.parse(row.content);
const ai = createAI();
if (!ai.configured) throw new Error('OPENAI_API_KEY is missing.');
const notes = await generateNotes(meeting, ai);
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON; CREATE TABLE meeting (id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL)');
db.prepare('INSERT INTO meeting VALUES (?, ?, ?)').run(meeting.id, 'validation', JSON.stringify(meeting));
const rag = createRAG(db, ai);
const question = 'Who committed to testing and invitations, and what deadlines did they state?';
const answer = await rag.ask('validation', { meetingId: meeting.id, question });
db.close();
await mkdir('exports', { recursive: true });
await writeFile(output, JSON.stringify({ meetingId: meeting.id, model: ai.model, embeddingModel: ai.embeddingModel, notes, question, answer }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, model: ai.model, actions: notes.actions.length, found: answer.found, citations: answer.citations.length }));
