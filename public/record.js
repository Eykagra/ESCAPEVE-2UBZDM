import { watchMeetMic } from './meet-mic.js';
import { createVisualMic } from './visual-mic.js';
import { MeetSpeakerTracker } from './meet-speakers.js';
import { createAudioMeter } from './audio-meter.js';
import { TranscriptBuffer } from './transcript-buffer.js';

const mimeType = 'audio/webm;codecs=opus';
const recordingLimit = 3600;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function speakerFor(word, channel, combined, personalMic) {
  const number = Number.isInteger(word?.speaker) && word.speaker >= 0 ? word.speaker : null;
  if (!combined) return number === null ? 'unknown' : 's' + number;
  if (channel === 0) {
    if (personalMic) return 'host';
    return number === null ? 'mic' : 'm' + number;
  }
  return number === null ? 'tab' : 'r' + number;
}

function groupWords(result, alternative, channel, combined, personalMic) {
  const lines = [];
  for (const word of alternative.words || []) {
    const speaker = speakerFor(word, channel, combined, personalMic);
    const last = lines.at(-1);
    const text = word.punctuated_word || word.word;
    if (!text) continue;
    const token = { text, start: Number(word.start) || 0, end: Number(word.end) };
    if (!Number.isFinite(token.end)) token.end = token.start;
    if (last?.speaker === speaker && token.start - last.end <= 1.5) {
      last.text += ' ' + text;
      last.end = token.end;
      last.tokens.push(token);
    } else {
      lines.push({ speaker, ...token, tokens: [token] });
    }
  }
  return lines.length ? lines : [
    { speaker: speakerFor(null, channel, combined, personalMic), text: alternative.transcript,
      start: Number(result.start) || 0, end: (Number(result.start) || 0) + (Number(result.duration) || 0) },
  ];
}

function getMicrophone() {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

function getMeetingTab() {
  const controller = globalThis.CaptureController ? new CaptureController() : undefined;
  controller?.setFocusBehavior?.('no-focus-change');
  return navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' },
    audio: { suppressLocalAudioPlayback: false },
    systemAudio: 'exclude',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
    controller,
  });
}

function validateTab(tab) {
  const surface = tab.getVideoTracks()[0]?.getSettings().displaySurface;
  if (!tab.getAudioTracks().length || surface !== 'browser') {
    throw new Error('Select a browser tab and turn on Share tab audio in the picker.');
  }
}

async function prepareChannels(context, mic, tab, followMeet) {
  await context.audioWorklet.addModule('/meeting-audio.js');
  const processor = new AudioWorkletNode(context, 'vinxa-meeting-audio', {
    numberOfInputs: 2,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions: { followMeet },
  });
  const output = context.createMediaStreamDestination();
  const micInput = context.createMediaStreamSource(new MediaStream(mic.getAudioTracks()));
  const tabInput = context.createMediaStreamSource(new MediaStream(tab.getAudioTracks()));
  micInput.connect(processor, 0, 0);
  tabInput.connect(processor, 0, 1);
  processor.connect(output);
  return { processor, stream: output.stream };
}

export async function startRecording({ source, language = 'en-IN', personalMic, micPaused = false, followMeet = false, micDetection = 'visual', token, update, interrupted }) {
  const combined = source === 'combined';
  followMeet = combined && followMeet;
  const followNames = followMeet && micDetection === 'extension';
  const needsTab = source === 'tab' || combined;
  if (!navigator.mediaDevices || !globalThis.MediaRecorder?.isTypeSupported(mimeType)) {
    throw new Error('Open Vinxa on localhost or HTTPS in Chrome or Edge to record.');
  }
  if (needsTab && !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Tab audio capture is unavailable in this browser. Try desktop Chrome or Edge.');
  }
  if (combined && (!globalThis.AudioContext || !globalThis.AudioWorkletNode)) {
    throw new Error('Combined audio capture requires a browser with AudioWorklet support.');
  }
  let context;
  let tab;
  let mic;
  let channels;
  let meter;
  let socket;
  let meetWatcher;
  let meetMicState = 'unknown';
  let meetMicReason = '';
  let meetMicUntil = 0;
  let micTracks = [];
  const meetSpeakers = new MeetSpeakerTracker();
  const speakerUpdate = () => ({
    names: meetSpeakers.names,
    identities: meetSpeakers.identities,
    detectedHostName: meetSpeakers.self?.name || '',
    speakerDiagnostics: meetSpeakers.diagnostics(followNames),
  });
  function syncMeetMic() {
    const until = meetMicUntil > Date.now() ? meetMicUntil : 0;
    micTracks.forEach(track => { track.enabled = until > 0; });
    channels?.processor.port.postMessage({ type: 'meet-mic', until });
  }
  const cleanup = () => {
    meter?.stop();
    meetWatcher?.close();
    for (const stream of [tab, mic, channels?.stream]) stream?.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  };
  try {
    // Invoke the browser tab picker from the same user gesture. The mic prompt
    // follows only after the user has picked a tab that actually supplies audio.
    const tabRequest = needsTab ? getMeetingTab() : null;
    if (tabRequest) {
      tab = await tabRequest;
      validateTab(tab);
      if (followMeet) {
        const micUpdate = (state, until, reason = '') => {
          meetMicUntil = until;
          syncMeetMic();
          if (state !== meetMicState || reason !== meetMicReason) {
            meetMicState = state;
            meetMicReason = reason;
            update({ meetMicState, meetMicReason });
          }
        };
        if (micDetection === 'visual') {
          meetWatcher = await createVisualMic(tab.getVideoTracks()[0]);
          meetWatcher.subscribe(({ state, until, reason }) => micUpdate(state, until, reason));
        } else {
          meetWatcher = watchMeetMic(tab.getVideoTracks()[0], micUpdate, (participants, observedAt) => {
            meetSpeakers.observe(participants, observedAt);
            update(speakerUpdate());
          });
          await meetWatcher.ready;
        }
      }
    }
    if (source !== 'tab') mic = await getMicrophone();
    micTracks = mic?.getAudioTracks() || [];
    if (followMeet) syncMeetMic();
    else if (combined && micPaused) micTracks.forEach(track => { track.enabled = false; });
    if (combined) {
      context = new AudioContext({ sampleRate: 16000 });
      const running = context.resume().then(() => true, () => false);
      channels = await prepareChannels(context, mic, tab, followMeet);
      if (!(await Promise.race([running, delay(3000).then(() => false)]))) {
        throw new Error('The browser did not start the audio engine. Return to Vinxa and try again.');
      }
    }
    const audioTracks = (mic || tab).getAudioTracks();
    if (!audioTracks.length) throw new Error('The browser did not provide a microphone track.');
    const inputTracks = [mic, tab].flatMap(stream => stream?.getTracks() || []);
    const credentials = await token();
    const parameters = new URLSearchParams({
      model: 'nova-3', interim_results: 'true', smart_format: 'true',
      endpointing: '500', punctuate: 'true', diarize_model: 'v1', language,
    });
    if (combined) {
      parameters.set('encoding', 'linear16');
      parameters.set('sample_rate', String(context.sampleRate));
      parameters.set('channels', '2');
      parameters.set('multichannel', 'true');
    }
    if (language === 'multi') {
      parameters.append('language_hint', 'en');
      parameters.append('language_hint', 'hi');
    }
    socket = new WebSocket('wss://api.deepgram.com/v1/listen?' + parameters, ['bearer', credentials.token]);
    await new Promise((resolve, reject) => {
      const unavailable = () => reject(new Error('Could not connect to live transcription. Check the network and Deepgram credentials.'));
      const timeout = setTimeout(unavailable, 9000);
      socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      socket.addEventListener('close', () => { clearTimeout(timeout); unavailable(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timeout); unavailable(); }, { once: true });
    });
    if (inputTracks.some(track => track.readyState === 'ended')) {
      throw new Error('Audio capture ended before recording started.');
    }
    const recorder = new MediaRecorder(channels?.stream || new MediaStream(audioTracks), {
      mimeType, audioBitsPerSecond: combined ? 96_000 : 64_000,
    });
    // Visualization is optional: a failed analyser must not interrupt capture.
    try {
      if (!context && globalThis.AudioContext) {
        context = new AudioContext();
        void context.resume().catch(() => {});
      }
      meter = createAudioMeter(context, channels?.stream || new MediaStream(audioTracks));
    } catch { meter = null; }
    const chunks = [];
    const transcript = new TranscriptBuffer();
    const latencies = [];
    const lastObservedEnds = new Map();
    let stopping = false;
    let resolveFlush;
    const start = performance.now();
    meetSpeakers.start(Date.now());
    const elapsed = () => (performance.now() - start) / 1000;
    const latest = () => ({
      ...transcript.snapshot(),
      duration: elapsed(),
      ...speakerUpdate(),
    });
    const onInterrupted = message => {
      if (stopping) return;
      interrupted(message);
    };
    const sendAudio = data => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 512 * 1024) {
        onInterrupted('The network could not keep up. Saving the recording and available transcript.');
      } else {
        socket.send(data);
      }
    };
    const closed = new Promise(resolve => socket.addEventListener('close', resolve, { once: true }));
    socket.addEventListener('close', () => {
      onInterrupted('The speech stream disconnected. Saving captured audio and available transcript.');
    });
    socket.addEventListener('message', event => {
      let result;
      try { result = JSON.parse(event.data); } catch { return; }
      const alternative = result.channel?.alternatives?.[0];
      if (result.type !== 'Results' || !alternative?.transcript) return;
      const channel = combined ? result.channel_index?.[0] : 0;
      // A missing/invalid channel must never be attributed to the recorder.
      if (channel !== 0 && channel !== 1) return;
      const wordEnd = alternative.words?.at(-1)?.end;
      const end = Number.isFinite(wordEnd) ? wordEnd : Number(result.start) + Number(result.duration);
      if (Number.isFinite(end) && end > (lastObservedEnds.get(channel) || 0) + .08) {
        latencies.push(Math.max(0, elapsed() - end));
        lastObservedEnds.set(channel, end);
      }
      const grouped = groupWords(result, alternative, channel, combined, personalMic || Boolean(meetSpeakers.self));
      const updateLines = channel === 1 && followNames ? grouped.map(line => meetSpeakers.identify(line, { final: result.is_final === true })) : grouped;
      transcript.accept(channel, updateLines, result.is_final === true);
      update(latest());
    });
    recorder.addEventListener('dataavailable', ({ data }) => {
      if (!data.size) return;
      chunks.push(data);
      if (!combined) sendAudio(data);
    });
    recorder.addEventListener('error', () => onInterrupted('The browser stopped capturing audio.'));
    inputTracks.forEach(track => track.addEventListener('ended', () => {
      onInterrupted(tab?.getTracks().includes(track) ? 'Tab sharing ended.' : 'Microphone capture ended.');
    }, { once: true }));
    if (channels) {
      channels.processor.port.onmessage = ({ data }) => {
        if (data instanceof ArrayBuffer) sendAudio(data);
        else if (data?.type === 'stopped') resolveFlush?.();
      };
      channels.processor.addEventListener('processorerror', () => onInterrupted('The browser audio engine stopped.'));
      if (followMeet) syncMeetMic();
      else if (micPaused) channels.processor.port.postMessage('pause-mic');
    }
    recorder.start(200);
    meter?.start();
    channels?.processor.port.postMessage('start');
    const limit = setTimeout(() => onInterrupted('The one-hour recording limit was reached.'), recordingLimit * 1000);

    return {
      getAudioSamples() { return meter?.read() || null; },
      get speakerDiagnostics() { return meetSpeakers.diagnostics(followNames); },
      get meetMicState() { return meetMicState; },
      get meetMicReason() { return meetMicReason; },
      get speakerNames() { return meetSpeakers.names; },
      get speakerIdentities() { return meetSpeakers.identities; },
      get detectedHostName() { return meetSpeakers.self?.name || ''; },
      setMicPaused(paused) {
        if (!channels || followMeet || stopping || micTracks.some(track => track.readyState !== 'live')) return false;
        // Disable the browser input and gate the mic channel in both audio outputs.
        micTracks.forEach(track => { track.enabled = !paused; });
        channels.processor.port.postMessage(paused ? 'pause-mic' : 'resume-mic');
        return true;
      },
      async stop() {
        stopping = true;
        clearTimeout(limit);
        const duration = elapsed();
        const stoppedAt = Date.now();
        if (channels && context.state === 'running') {
          const flushed = new Promise(resolve => { resolveFlush = resolve; });
          channels.processor.port.postMessage('stop');
          await Promise.race([flushed, delay(300)]);
        }
        if (recorder.state !== 'inactive') {
          const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
          recorder.stop();
          await Promise.race([stopped, delay(1200)]);
        }
        cleanup();
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'CloseStream' }));
          await Promise.race([closed, delay(4500)]);
        }
        const lines = transcript.finish();
        if (socket.readyState !== WebSocket.CLOSED) socket.close();
        latencies.sort((a, b) => a - b);
        return {
          lines, duration, ...speakerUpdate(),
          speakerDiagnostics: meetSpeakers.diagnostics(followNames, stoppedAt),
          waveform: meter?.waveform() || [],
          latency: latencies.length ? latencies[Math.ceil(latencies.length * .95) - 1] : null,
          audio: chunks.length ? new Blob(chunks, { type: 'audio/webm' }) : null,
        };
      },
    };
  } catch (error) {
    cleanup();
    socket?.close();
    throw error;
  }
}
