# Vinxa Live

Vinxa Live records your microphone, a shared meeting tab, or both. It shows a timestamped transcript as people speak and turns the saved conversation into notes.

Live transcription keeps continuous speech from the same speaker in one block instead of starting a row for every provider response or punctuation mark. Interim words update the same block immediately, including across brief thinking pauses. A speaker change or pause longer than 3 seconds starts a new block; long blocks also break at sentence boundaries for readability, with a size limit that fits saved transcript lines. Microphone and tab turns stay separate. Stopping preserves the latest interim tail if the provider disconnects before finalizing it. Recognition and punctuation accuracy still depend on the speech provider.

## Run locally

Use Node.js 22.13 or later. The dashboard uses React and React DOM, compiled with esbuild. The backend uses Node.js HTTP APIs and SQLite. Install the dependencies once:

```powershell
npm.cmd install
```

Build the dashboard and start the Node server:

```powershell
npm.cmd start
```

For development, run `npm.cmd run dev`. React source changes rebuild automatically; refresh the browser to see them. The Node backend restarts when its source changes. `npm.cmd run build` produces the production bundle in `public/dist/`; after building, `node --env-file-if-exists=.env server.js` starts the backend without rebuilding.

### Project structure

- `src/App.jsx`: React workspace, recording flow, saved notes, search, and read-only sharing.
- `src/components.jsx`: shared React UI components and the dashboard waveform.
- `src/api.js`: frontend client for the Node API.
- `src/MeetingChat.jsx`, `src/ActionList.jsx`: cited transcript chat and evidence-linked tasks.
- `server/ai.js`, `server/notes.js`, `server/rag.js`: OpenAI client, grounded notes extraction, and cached semantic retrieval.
- `server/transcript.js`, `server/audio-refinement.js`, `public/transcript-words.js`: saved-audio accuracy pass, transcript/action edits, and word timing alignment.
- `public/record.js`, `public/meeting-audio.js`: browser capture and streaming audio engine.
- `server.js`: Node HTTP backend, provider credentials, meeting APIs, and SQLite persistence.
- `scripts/build.js`, `scripts/dev.js`: production build and local development runner.

Run `npm.cmd test` for the audio and speaker unit tests. Run `npm.cmd run test:e2e` for dashboard and sharing checks in installed desktop Chrome and Edge. Browser tests start a separate server on port 3178, use `.test-data/` instead of your meetings database, and disable cloud provider calls.

Run `npm.cmd run test:ai` for the action-item and RAG chat browser checks. These use a separate server on port 3180 and test-only OpenAI response fixtures; they do not spend credits. `node --env-file=.env scripts/check-meeting-ai.js` performs an explicitly paid, real-provider check against a read-only copy of the saved Launch Plan transcript and saves the result to `exports/Launch Plan-ai-check.json`. A completed result is reused to avoid duplicate requests.

Open [Vinxa Live](http://127.0.0.1:3000/) in desktop Chrome or Edge. The dashboard, meeting library, search, and action items show only meetings saved in your workspace. A new workspace starts empty with zero statistics; there are no bundled sample meetings or practice replays.

For real recordings, copy `.env.example` to `.env`, set `DEEPGRAM_API_KEY` to a key with permission to issue short-lived tokens, and restart. Add `OPENAI_API_KEY` for AI notes. Without it, the app creates labeled transcript highlights and extracts simple commitments and decisions. If AI generation fails, the recording and transcript remain available and note generation can be retried.

### Accuracy and editing

When OpenAI is configured, stopping a recording saves its audio, runs an audio transcription accuracy pass, then generates notes from the corrected transcript. `OPENAI_TRANSCRIPTION_MODEL` defaults to `gpt-transcribe`. This sends saved audio to OpenAI and consumes transcription credits in addition to notes/chat usage. Recordings larger than 24 MB are compressed locally to mono MP3 using the bundled `ffmpeg-static` binary before upload. A failed or uncertain alignment keeps the existing transcript and audio; **Retry accuracy pass** is available in the owner view. Older saved recordings can use **Improve transcript**. Successfully completed passes are reused for unchanged audio/model, including after manual corrections, to avoid accidental duplicate billing.

New recordings retain speech-provider word timestamps. Click any transcript word to play from its position. OpenAI file transcription does not supply word timestamps, so corrections are aligned to the live words: unchanged words retain their timing, while replacements/insertions are marked approximate. Legacy recordings without word timing use approximate positions within each saved block. Speaker labels and original line indices are retained; this is an accuracy pass, not new speaker diarization. Segments that cannot be assigned safely keep their live wording. The original transcript is backed up privately and omitted from shared responses.

Use the pencil beside a transcript block to edit its text. **Save & refresh notes** saves the correction, clears stale chat context and retrieval caches, and regenerates notes. Audio bounds and speaker labels remain stable; changed word positions can be approximate. If note generation fails, the text edit remains saved and a stale-notes notice offers a refresh. Conflicting edits are rejected rather than silently overwriting a newer transcript.

Use the pencil beside an action item in the dashboard, action list, or meeting notes to change its task, owner, or deadline. These edits and completion state persist in SQLite. Regenerating notes retains manually edited tasks. Shared links show current notes and transcript but have no editing, owner chat, or audio playback controls.

The server listens on loopback by default. Read-only links are reachable only where the server is reachable. A cross-device demo needs HTTPS, persistent storage and a configured `VINXA_ACCESS_CODE` (HTTP Basic username `vinxa`). Use real user sign-in and a hosted data policy before a wider rollout.

## Action items and transcript chat

Set `OPENAI_API_KEY` and restart the server to enable AI notes and chat. `OPENAI_MODEL` selects the notes/chat model (default `gpt-6-luna`); `OPENAI_EMBEDDING_MODEL` selects the search model (default `text-embedding-3-small`). Existing `.env` values are honored. With no key, notes use a conservative, labeled local extractor and chat explains that configuration is required.

Action extraction joins fragmented transcript turns, follows accepted assignments, and includes an owner, verbatim deadline wording when stated, and original transcript source lines. It leaves owners or deadlines blank when unsupported. Completion is saved in SQLite for new tasks, retained when the same task is regenerated, and shown in Markdown exports. Existing meetings can use **Refresh notes** to regenerate richer tasks; older tasks without IDs keep their browser-local completion behavior. **View source** highlights the cited line and plays its audio when available.

**Ask this meeting** appears in saved owner views. **Ask meetings** in the sidebar searches all saved transcripts in the current browser workspace. Questions and follow-ups use relevant transcript chunks retrieved through semantic similarity plus keyword matching. Each supported answer cites a meeting and original transcript timestamp. Click a source to revisit it. Chat uses saved transcripts, so speech-recognition mistakes can carry into its answers.

The first question indexes the relevant saved meetings using OpenAI embeddings. Vectors and source chunks are cached in a SQLite `transcript_index` table. Title, transcript, or speaker-name changes invalidate the cache; deleting a meeting cascades to its cached index and clears in-page chat history. Retrieval and answers recheck ownership and source freshness. Shared links cannot use owner chat or expose retrieval vectors. Transcript passages and chat context are sent to OpenAI for answers with response storage disabled; OpenAI provider retention is separate. Chat history is held only in page memory and is reset on reload. Indexing and chat consume API credits. Searches above 1,000 chunks require a narrower, single-meeting scope.

## Listen and visualize audio

During recording, **Live sound** shows the captured signal. A flat line means quiet audio.

![Live recording with an audio waveform and timestamped speaker turns](docs/screenshots/live-waveform.png)

In saved meetings with audio, the waveform appears automatically with Play/Pause, volume, and playback-speed controls. Click a transcript timestamp to play from that moment. The matching transcript lines are highlighted as audio plays, and the recording player stays visible while scrolling. Click or use the arrow keys on the waveform to seek. New recordings save a lightweight sound-level overview; older recordings are loaded and analysed locally when opened. Audio playback and its visualization are available to the owner only; shared read-only notes have plain timestamps.

![Launch Plan recording with a saved audio waveform, the 00:15 transcript turn highlighted, AI summary, decisions, and action items](docs/screenshots/timestamp-playback.png)

Click a timestamp such as **00:15** to hear that speaker's turn, or click a word for a more precise position. The Launch Plan screenshot shows the selected turn highlighted alongside the saved waveform, AI summary, decisions, and action items. The live-recording screenshot above uses synthetic audio and fixture transcript text from a browser check.

## Follow Google Meet’s mute button

**Start recording** opens the React recording dialog with a title, audio source, optional display name, language, and consent. Choose microphone, meeting tab, or both. In combined mode, enable **Follow Google Meet mute** and choose **Automatic visual detection · no extension**. A locally trained small CNN finds your mic control automatically. The companion extension remains an optional detection method for mute state and participant names.

### Visual detection without an extension

1. Choose **Microphone + meeting tab**, enable **Follow Google Meet mute**, and leave **Mic detection** on **Automatic visual detection**. Confirm consent and select the actual Meet tab with **Share tab audio** enabled.
2. Recording starts directly. No button selection, example captures, calibration, or extension is required. Keep Meet's bottom toolbar visible. The live status reports **Meet mic on**, **Meet mic muted**, or **Meet status unavailable · Vinxa mic paused**.
3. Toggle the Meet mic to verify it follows both appearances. Generic mic/remote speaker labels remain available and can be renamed in saved notes.

The shipped CNN has 3,569 parameters, takes 24 × 24 RGB button crops, and predicts mic muted, mic on, camera, hang-up, or other. Button background components propose locations; the network recognizes the icons, and toolbar geometry requires a matching camera and hang-up control to the mic's right. Multiple mic candidates or uncertain predictions return unknown. This prevents isolated participant mute badges and the pink camera button from authorizing microphone capture in the supplied fixtures. The model is a 37 KB JavaScript weights module with no ML runtime dependency. Inference runs in a module Web Worker so it does not block the recording UI. At runtime frames stay in browser memory and are never saved or uploaded.

Detection runs at up to 10 checks per second as fresh shared-tab frames arrive. Unmuting needs consecutive observations at least 80 ms apart; muted or unknown results immediately revoke the mic lease. Stopped or delayed frames expire the lease after 1.5 seconds, allowing a low-motion capture delivering one frame per second to remain connected. The existing AudioWorklet enforces expiry even if the page's JavaScript stalls. Tab audio continues. After resizing, the detector searches again automatically. Hidden controls, unsupported layouts, browser throttling, model-loading failure, and ambiguous images pause the mic. Visual detection has sampling delay and can misclassify unfamiliar screens; the confidence threshold is not a guarantee.

Run `npm.cmd run test:e2e -- --config=playwright.visual.config.js` for the visual and extension mic checks in Chrome and Edge. This suite uses port 3182, `.test-data-visual-mic/`, and `test-results-visual-mic/` to avoid interfering with other local test runs.

Training is reproducible with `python training/meet-mic/train.py` (Python, PyTorch, NumPy and Pillow are training-only dependencies). Two user-supplied toolbar images provide the examples. The script creates 6,000 augmented training crops and 1,500 validation crops with position, scale, brightness, saturation, blur, compression and noise variations, and includes other toolbar controls and generated shapes as negatives. It trains for 20 epochs and exports the browser weights, numerical-parity fixtures, and `training/meet-mic/training-report.json`.

The augmented validation accuracy is 99.73%, but those samples share the two original training images. The two full-screen user screenshots were excluded from training, yet come from the same session and resemble the toolbar crops; they are smoke tests, not independent real-world validation. The 31 detector fixture cases include resizes, shifts, JPEG compression, brightness changes, hidden toolbar, covered mic, missing camera/hang-up context, and ambiguous duplicate toolbars. Generate them with `python training/meet-mic/prepare-fixtures.py`. Node tests also check that the exported browser CNN reproduces PyTorch logits. Chrome/Edge tests use actual screenshot frames through canvas capture, the real model worker, audio capture, automatic mute transitions, resizing, stale frames, worker-loading failure and cleanup. New Meet layouts, light themes, mobile controls, different devices, and a live Meet call remain unvalidated.

### Companion extension (optional)

Deepgram transcription defaults to **English (India)** (`en-IN`). Choose **English and Hindi** for multilingual transcription when the conversation switches languages.

1. In Chrome, open `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select this project’s `meet-extension` folder.
2. Refresh Vinxa at `http://localhost:3000/` or `http://127.0.0.1:3000/` and refresh the Meet tab. Join or rejoin the call using Meet in English.
3. Choose **Start recording**, keep **Microphone + meeting tab**, select **Follow Google Meet mute**, choose **Companion extension · mute and speaker names**, enter your details, confirm consent, and share the actual Meet tab with **Share tab audio** on.
4. Confirm the Vinxa status changes between **Meet mic on** and **Meet mic muted** as you use Meet’s button. If the button’s state is unavailable, Vinxa shows that its mic is paused and continues with tab audio only.

The recording dialog explicitly reports when automatic Meet names are off. During recording, **Speaker naming** shows whether Meet is connected, detected participant names and IDs, remote speaking indicators, and counts of named versus anonymous remote transcript segments. A connected extension or a visible participant roster alone does not establish a voice match. Missing tiles, an unidentified local tile, overlapping speakers, and an expired signal are reported separately.

Saved owner views retain bounded speaker diagnostics, including participants observed, final segment counts, and reasons segments stayed anonymous. These diagnostics are excluded from shared-note responses. Older recordings without diagnostics cannot establish retrospectively whether the Meet option was off or participant detection failed. Browser tests simulate extension signals and speech-provider responses while using actual browser audio; a real Meet call is still needed to validate current tile markup.

The companion reads the state of Meet’s microphone control and passes only that state and an ephemeral tab identifier to local Vinxa. The app checks that identifier against Chrome’s capture handle for the tab you actually shared. The browser audio process silences the mic when the state expires, even if Vinxa’s page is busy. This pilot depends on the current English Meet controls, so test the status with your call before relying on it. For strict recording rules, use the meeting platform’s native recording or transcript. [Chrome Capture Handle](https://developer.chrome.com/docs/web-platform/capture-handle)

The name field labels speech from your microphone. Leave it empty when sharing a microphone with others. Remote speakers can be renamed in saved notes. The dialog reports connection problems before capture starts, and the live screen reports a lost mute signal while keeping the microphone paused.

### Participant names and speaking indicators

Companion version 0.2.1 reads participant IDs and the names displayed on visible Meet tiles. It identifies the local tile using its self-only controls and reads the positive audio-level classes used by Meet's animated voice bars and avatar rings. Hidden indicators, idle levels, and visible muted-microphone icons do not count as speech. When one remote participant is active for at least 80% of a transcript segment, with sufficient fresh observations, Vinxa applies that participant's name to the segment. Overlap, missing tiles, stale observations, and short or uncertain segments keep anonymous labels.

Names are tied to participant IDs within the recording, so duplicate display names remain distinct. The original speech-provider speaker ID is retained on attributed lines. Detected names remain editable and are used by summaries, actions, search, Markdown export, and shared notes.

After updating the local extension files, reload **Vinxa Live for Google Meet** on Chrome's Extensions page, then refresh Meet and Vinxa before starting a new recording. The extension depends on Meet's current tile markup. The names and local tile were verified on a live two-person Meet session. Positive speaking-meter transitions still need a live validation with the updated companion.

For a room conversation, choose **Start recording**, then select **Microphone only** as the audio source. This captures the room through your microphone with separate speaker labels.

The browser sends synchronized audio with the mic on the first channel and the tab on the second. Deepgram returns timestamps and a channel number, and Vinxa uses that channel to tell the mic and tab apart. The separate channels help when one person on each source speaks at the same time. Speakers who overlap within the same source are harder to distinguish. A mic can still pick up nearby voices or sound from speakers. Vinxa uses echo cancellation and lets you confirm when the mic is personal. If either source ends, Vinxa stops the session and saves the available audio and transcript. [Deepgram multichannel streaming](https://developers.deepgram.com/docs/multichannel)

## Data flow and consent

```mermaid
flowchart LR
    C[Consent and browser microphone or tab picker] --> B[Browser audio capture]
    B --> D[Deepgram live speech recognition with separate channels in combined mode]
    D --> T[Timestamped transcript with speaker IDs]
    B --> S[(Vinxa SQLite audio and notes)]
    T --> S
    S --> N[Optional OpenAI meeting notes]
    N --> S
    S --> E[Workspace, export and revocable read-only link]
```

The app asks the operator to confirm everyone agrees and visibly indicates recording. It begins capture only after browser permissions are granted. Only audio is recorded or transmitted from a shared tab. Browser capture does not notify other callers that Vinxa is recording, so the operator must tell them.

The local SQLite database stores audio, transcripts and notes. Cloud speech uses short-lived browser tokens with the long-lived key held by the server. If AI notes are enabled, the transcript is submitted to OpenAI with response storage disabled. The owner's browser cookie controls edit and delete access. Read-only links expose the notes and transcript without audio. Deletion removes the meeting and audio from the app database and invalidates its link. Copies already exported, backups and cloud provider retention are separate.

## Speaker identity and platform limits

| Source | What it provides | Vinxa approach |
| --- | --- | --- |
| Browser microphone or shared tab | The selected source's audio. Tab capture does not supply a participant-to-voice mapping. A call tab may play remote voices without playing the recording laptop's own mic. | Use combined mode to capture both. Keep the mic and tab labeled separately and order transcript lines using the same clock. Rename remote voices manually. |
| Zoom | Realtime Media Streams can deliver speaker-attributed transcript segments and separate participant audio, with participant IDs and display names. It requires an eligible Zoom account, an RTMS app and the relevant scopes. | First integration for automatic names during a call. Prototype with transcript access and store the Zoom participant ID separately from the display name. |
| Microsoft Teams | Microsoft Graph retrieves Teams-generated transcript files after the meeting when policies and permissions allow it. Microsoft recommends Graph transcripts over real-time media bots for AI meeting scenarios. Production raw-media bots require .NET and Windows Server in Azure. | Import Graph transcripts after the call and use the names present in the transcript. Keep browser capture as the live option. |
| Google Meet | Meet REST exposes post-call transcript entries linked to participants when transcription is enabled and the caller has access. Google discontinued the live Media API preview and plans to shut down its endpoints on January 15, 2027. | Fetch Meet transcript entries and their participant records after the call. Keep browser capture as the live option. |

Post-call imports should keep the original live text and show which labels came from a platform. Match transcript windows by time and text, with review for ambiguous matches. Participant rosters alone cannot identify voices in a mixed stream.

Sources include [Chrome tab capture](https://developer.chrome.com/docs/web-platform/screen-sharing-controls), [Deepgram diarization](https://developers.deepgram.com/docs/diarization/), [Zoom meeting media](https://developers.zoom.us/docs/rtms/meetings/media/), [Zoom RTMS setup](https://developers.zoom.us/blueprints/realtime-compliance-advisor/), [Teams transcript API](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/meeting-transcripts/overview-transcripts), [Teams media bots](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/calls-and-meetings/real-time-media-concepts), [Google Meet transcript entries](https://developers.google.com/workspace/meet/api/guides/artifacts), and [Google Meet release notes](https://developers.google.com/workspace/meet/release-notes).

Zoom AI Companion already offers meeting summaries and next steps. Teams Intelligent Recap offers summaries, tasks, and mentions. Google Meet's Gemini notes produce a Google Doc with discussion highlights and next steps on eligible accounts. Vinxa's product opportunity is to gather decisions and commitments from different meeting platforms into one searchable workspace. [Zoom AI Companion](https://support.zoom.com/hc/pb/article?id=zm_kb&sysparm_article=KB0057861) · [Teams Meeting Recaps](https://support.microsoft.com/en-us/teams/meetings/meeting-recap-app-teams) · [Google Meet notes](https://support.google.com/meet/answer/14754931?hl=en)

## Verify with real calls

1. Record a call in combined mode in Chrome and Edge. Have the local recorder and a remote participant speak separately and over each other. Verify the local recording name stays on the mic channel, the remote speaker stays on the tab channel, and the saved recording contains both. Repeat in single-source modes and with tab audio unchecked.
2. Script ten timestamped phrases, including crosstalk and an English/Hindi exchange. Compare the time from speech to first visible text and count mistakes and mislabeled turns. The saved meeting's estimated p95 uses streaming word times and is an approximation. The brief's two-second target still needs a real-call measurement.
3. Stop immediately after a final commitment. Check that the final words appear. Rename the committing speaker and verify the action owner changes in the notes.
4. Open a read-only link in a second browser, export the notes, and delete the recording. Confirm the link fails after deletion.

The platform integrations remain planned work. Browser capture gives Vinxa the audio source, while a manual name or platform-provided speaker ID supplies a name.
