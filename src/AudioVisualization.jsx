import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button } from './components.jsx';
import { formatTime, waveformBars } from './audio-utils.js';

export function LiveSound({ recording, phase }) {
  const canvas = useRef(null);
  const status = useRef(null);
  useEffect(() => {
    if (phase !== 'recording') return;
    let frame;
    let lastStatus = '';
    const draw = () => {
      const el = canvas.current;
      const ctx = el.getContext('2d');
      const { width, height } = el.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio, 2);
      if (el.width !== Math.round(width * dpr) || el.height !== Math.round(height * dpr)) {
        el.width = Math.round(width * dpr); el.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const samples = recording?.getAudioSamples?.();
      let peak = 0;
      ctx.beginPath();
      for (let x = 0; x < width; x++) {
        const sample = samples?.[Math.floor(x / width * samples.length)] || 0;
        peak = Math.max(peak, Math.abs(sample));
        const y = height / 2 - Math.max(-1, Math.min(1, sample * 2)) * height * .42;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#dedee5'; ctx.lineWidth = 2; ctx.stroke();
      const label = samples ? (peak > .01 ? 'Sound detected' : 'Quiet · waiting for sound') : 'Sound visualization unavailable';
      if (label !== lastStatus) { status.current.textContent = label; lastStatus = label; }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [recording, phase]);
  return <section className="sound-panel no-print" aria-label="Live sound">
    <div className="sound-caption"><strong>Live sound</strong><span ref={status}>{phase === 'recording' ? 'Listening…' : 'Capture stopped'}</span></div>
    <canvas ref={canvas} className="live-sound" role="img" aria-label="Live captured audio waveform" />
  </section>;
}

export const AudioPlayer = forwardRef(function AudioPlayer({ meeting, onPosition }, ref) {
  const audio = useRef(null);
  const pending = useRef(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(meeting.duration || 0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState('1');
  const [peaks, setPeaks] = useState(meeting.waveform || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [waveError, setWaveError] = useState('');
  const controller = useRef(null);
  const decoder = useRef(null);
  const mounted = useRef(true);
  const url = `/api/meetings/${meeting.id}/audio`;
  useEffect(() => {
    mounted.current = true;
    if (!meeting.waveform?.length) void loadWaveform();
    return () => {
      mounted.current = false; controller.current?.abort();
      if (decoder.current && decoder.current.state !== 'closed') void decoder.current.close().catch(() => {});
    };
  }, []);
  function position() {
    setTime(audio.current.currentTime);
    onPosition(audio.current.currentTime);
  }
  function seek(seconds, play = false) {
    const el = audio.current;
    const target = Math.max(0, Math.min(seconds, Math.max(0, duration - .01)));
    setError('');
    if (el.readyState === 0) { pending.current = target; el.load(); }
    else { el.currentTime = target; position(); }
    if (play) void el.play().catch(() => { if (mounted.current) setError('Could not play this recording. Try the audio controls.'); });
  }
  useImperativeHandle(ref, () => ({ seek }), [duration]);
  async function loadWaveform() {
    setLoading(true); setWaveError('');
    controller.current = new AbortController();
    try {
      const response = await fetch(url, { signal: controller.current.signal });
      if (!response.ok) throw new Error('Audio unavailable');
      // Decode older recordings automatically at a low rate to limit memory.
      const bytes = await response.arrayBuffer();
      if (!mounted.current) return;
      const context = new AudioContext({ sampleRate: 8000 });
      decoder.current = context;
      const buffer = await context.decodeAudioData(bytes);
      const result = new Array(600).fill(0);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) {
          const bucket = Math.min(599, Math.floor(i / data.length * 600));
          result[bucket] = Math.max(result[bucket], Math.abs(data[i]));
        }
      }
      if (mounted.current) { setPeaks(result); setDuration(buffer.duration); }
    } catch (failure) {
      if (mounted.current && failure.name !== 'AbortError') setWaveError('Waveform unavailable. You can still use the audio controls.');
    } finally {
      if (decoder.current?.state !== 'closed') await decoder.current?.close().catch(() => {});
      if (mounted.current) setLoading(false);
    }
  }
  const bars = waveformBars(peaks);
  return <section className="panel recording-player no-print" aria-label="Recording playback">
    <div className="section-head"><h2>Recording</h2><span className="pill quiet">{playing ? 'Playing' : 'Audio replay'}</span></div>
    <div className="audio-waveform" aria-busy={loading}>
      {bars.length > 0 ? <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Recording audio waveform">{bars.map((peak, i) => {
        const height = Math.max(2, Math.min(1, Math.sqrt(peak)) * 80);
        return <rect key={i} x={i / bars.length * 1000} y={(100 - height) / 2} width={Math.max(1, 1000 / bars.length - 2)} height={height} rx="2" fill={i / bars.length <= time / duration ? '#dedee5' : '#55565f'} />;
      })}<line x1={time / Math.max(duration, .01) * 1000} x2={time / Math.max(duration, .01) * 1000} y1="5" y2="95" stroke="#fafafa" strokeWidth="2" /></svg> : <span className="waveform-placeholder" role="status">{loading ? 'Loading waveform…' : 'Audio timeline'}</span>}
      <input type="range" min="0" max={duration || 0} step="0.1" value={Math.min(time, duration)} aria-label="Seek recording" aria-valuetext={`${formatTime(time)} of ${formatTime(duration)}`} onChange={event => seek(Number(event.target.value))} />
    </div>
    <div className="sound-caption"><span>{formatTime(time)} / {formatTime(duration)}</span><span>Click a transcript time to listen</span></div>
    <div className="playback-controls">
      <Button className="primary compact" onClick={() => {
        if (!audio.current.paused) audio.current.pause();
        else seek(audio.current.ended ? 0 : pending.current ?? audio.current.currentTime, true);
      }}>{playing ? 'Pause' : 'Play'}</Button>
      <label className="playback-volume">Volume<input type="range" min="0" max="1" step="0.05" value={volume} onChange={event => {
        const value = Number(event.target.value); setVolume(value); audio.current.volume = value;
      }} /></label>
      <label className="playback-speed"><span className="visually-hidden">Playback speed</span><select className="input" value={speed} onChange={event => {
        setSpeed(event.target.value); audio.current.playbackRate = Number(event.target.value);
      }}>{['0.75', '1', '1.25', '1.5', '2'].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
    </div>
    <audio ref={audio} hidden preload="none" src={url} aria-label="Meeting recording" onLoadedMetadata={() => {
      if (Number.isFinite(audio.current.duration)) setDuration(audio.current.duration);
      if (pending.current !== null) { audio.current.currentTime = pending.current; pending.current = null; }
      position();
    }} onDurationChange={() => { if (Number.isFinite(audio.current.duration)) setDuration(audio.current.duration); }}
      onTimeUpdate={position} onSeeked={position} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); position(); }}
      onError={() => setError('This audio could not be loaded. Try reopening the meeting.')} />
    {(error || waveError) && <p className="inline-error" role="alert">{error || waveError}</p>}
    {waveError && <Button className="compact" disabled={loading} onClick={loadWaveform}>Retry waveform</Button>}
  </section>;
});
