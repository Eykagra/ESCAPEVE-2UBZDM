# Vinxa Live

Record a meeting in your browser. Get a live transcript, clear notes, and action items you can share before your next call.

## Workspace

Recent meetings, captured time, and open action items in one place.

![Vinxa dark workspace with recent meetings and open action items](docs/screenshots/dashboard.png)

## Meeting notes and audio playback

Replay the waveform, click a transcript timestamp or word to listen, and review the summary, decisions, and assigned tasks.

![Launch Plan meeting with audio waveform, highlighted transcript, AI summary, decisions, and action items](docs/screenshots/meeting-notes.png)

## Features

- **Live transcription:** microphone + meeting tab capture with speaker labels and timestamps.
- **Automatic Meet mute detection:** a locally trained model follows your microphone button without an extension.
- **Audio replay:** waveform, timestamp and word navigation, volume, and playback speed.
- **AI notes:** summaries, decisions, and action items with owners, deadlines, and transcript evidence.
- **Accuracy and editing:** reprocess saved audio, correct transcript text, refresh notes, and edit tasks.
- **Ask meetings:** search your transcripts with AI and jump to cited moments.
- **Sharing:** revocable read-only notes links, Markdown export, and Print / PDF.

## Quick start

Requires **Node.js 22.13+** and desktop **Chrome or Edge**.

```powershell
npm install
Copy-Item .env.example .env
```

Add your keys to `.env`:

```dotenv
DEEPGRAM_API_KEY=your_deepgram_key
OPENAI_API_KEY=your_openai_key
```

Deepgram enables live transcription. OpenAI enables audio refinement, AI notes, and transcript chat; these features consume API credits. Model settings are available in `.env.example`.

```powershell
npm start
```

Open [Vinxa at localhost:3000](http://127.0.0.1:3000). If port 3000 is already in use, stop the previous server before starting another instance.

## Record your first meeting

1. Click **New recording**, enter a title and optional name, choose the language, and confirm consent.
2. Select your Google Meet tab with **Share tab audio** enabled. Allow microphone access and keep Meet's bottom toolbar visible.
3. Watch the transcript and waveform. Click **Stop recording** to save audio and generate notes.
4. Review or edit the results, replay a moment, ask a question, or share the notes.

Mute detection pauses your microphone when the control cannot be identified; tab audio continues. The model detects mute state, not participant names. Remote speaker labels can be renamed. Corrected or estimated word positions may be approximate.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Rebuild frontend and restart backend on changes |
| `npm run build` | Build the React dashboard |
| `npm test` | Run unit tests |
| `npm run test:e2e` | Run Chrome and Edge browser checks |
| `npm run test:ai` | Check notes, editing, and chat with mock AI responses |

**Stack:** React, esbuild, Node.js HTTP server, SQLite, browser audio APIs, Deepgram, and OpenAI.

Source lives in `src/` (React), `public/` (styles and browser audio), and `server/` (notes, transcription refinement, and retrieval).

## Data and sharing

Record with everyone's consent. Audio, transcripts, and notes are stored in the local SQLite database. Deepgram receives live audio; configured OpenAI features receive saved audio or transcript content. Keep `.env` and `data/` private.

Shared links include notes and transcripts, without audio or editing controls. The local server must be reachable for others to open them. Cross-device hosting requires HTTPS and `VINXA_ACCESS_CODE`; this local workspace does not provide full multi-user sign-in.

See [technical notes](docs/technical-notes.md) for architecture, model validation, privacy details, and platform limitations.
