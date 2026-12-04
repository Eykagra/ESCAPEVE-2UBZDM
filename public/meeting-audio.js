class MeetingAudioProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions } = {}) {
    super();
    this.framesPerPacket = Math.round(sampleRate * 0.05);
    this.packet = new Int16Array(this.framesPerPacket * 2);
    this.offset = 0;
    this.recording = false;
    this.micEnabled = true;
    this.followMeet = Boolean(processorOptions?.followMeet);
    this.meetMicUntil = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'start') this.recording = true;
      if (data === 'pause-mic') this.micEnabled = false;
      if (data === 'resume-mic') this.micEnabled = true;
      if (data?.type === 'meet-mic') this.meetMicUntil = data.until;
      if (data === 'stop') {
        this.recording = false;
        this.flush();
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  flush() {
    if (!this.offset) return;
    const packet = this.offset === this.packet.length ? this.packet : this.packet.slice(0, this.offset);
    this.port.postMessage(packet.buffer, [packet.buffer]);
    this.packet = new Int16Array(this.framesPerPacket * 2);
    this.offset = 0;
  }

  pcm(sample) {
    const value = Math.max(-1, Math.min(1, sample));
    return Math.round(value * (value < 0 ? 32768 : 32767));
  }

  process(inputs, outputs) {
    const [mic, tab] = outputs[0];
    if (!this.recording || !mic || !tab) return true;

    // Input 0 is the local mic. Input 1 is the shared tab. Never sum them.
    const micInput = inputs[0][0];
    const tabInput = inputs[1][0];
    const includeMic = this.micEnabled && (!this.followMeet || Date.now() < this.meetMicUntil);
    for (let i = 0; i < mic.length; i++) {
      mic[i] = includeMic ? (micInput?.[i] ?? 0) : 0;
      tab[i] = tabInput?.[i] ?? 0;
      this.packet[this.offset++] = this.pcm(mic[i]);
      this.packet[this.offset++] = this.pcm(tab[i]);
      if (this.offset === this.packet.length) this.flush();
    }
    return true;
  }
}

registerProcessor('vinxa-meeting-audio', MeetingAudioProcessor);
