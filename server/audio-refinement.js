import { spawn } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';

// Keep long recordings below the file API limit without imposing a browser decode.
export async function transcriptionAudio(audio) {
  if (audio.length <= 24_000_000) return { audio, type: 'audio/webm', filename: 'meeting.webm' };
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', 'pipe:1'], { windowsHide: true });
    const chunks = []; let size = 0;
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Audio preparation timed out.')); }, 120000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 25_000_000) { child.kill(); reject(new Error('The recording is too large for the accuracy pass.')); }
      else chunks.push(chunk);
    });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code !== 0 || !size) reject(new Error('Could not prepare the saved audio for transcription.'));
      else resolve({ audio: Buffer.concat(chunks), type: 'audio/mpeg', filename: 'meeting.mp3' });
    });
    child.stdin.end(audio);
  });
}
