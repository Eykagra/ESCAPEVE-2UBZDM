import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve, basename, extname } from 'node:path';

const input = resolve(process.argv[2] || 'exports/Launch Plan-d76d2fed.webm');
const stem = input.slice(0, -extname(input).length) + '.gpt-transcribe';
const output = stem + '.txt';
const apiKey = process.env.OPENAI_API_KEY?.trim();
if (!apiKey) throw new Error('OPENAI_API_KEY is missing from the environment.');
// Avoid a second paid request when the saved result is already available.
try {
  await stat(output);
  console.log(JSON.stringify({ status: 'already_saved', transcript: output }));
  process.exit(0);
} catch (error) { if (error.code !== 'ENOENT') throw error; }

const bytes = await readFile(input);
const body = new FormData();
body.append('file', new Blob([bytes], { type: 'audio/webm' }), basename(input));
body.append('model', 'gpt-transcribe');
body.append('response_format', 'json');
// No script or expected dialogue is supplied, to keep the accuracy check fair.
const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
  method: 'POST', headers: { Authorization: 'Bearer ' + apiKey },
  body, signal: AbortSignal.timeout(120000),
});
const result = await response.json();
if (!response.ok) {
  const message = String(result.error?.message || 'Transcription failed').replaceAll(apiKey, '[redacted]');
  console.error(JSON.stringify({ status: response.status, code: result.error?.code, message }));
  process.exit(1);
}
if (typeof result.text !== 'string' || !result.text.trim()) throw new Error('The provider returned no transcript text.');
await writeFile(stem + '.json', JSON.stringify({ model: 'gpt-transcribe', input: basename(input), response: result }, null, 2) + '\n', { flag: 'wx' });
await writeFile(output, result.text.trim() + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: 'saved', transcript: output, response: stem + '.json' }));
