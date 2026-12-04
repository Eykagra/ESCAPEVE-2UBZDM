import { useEffect, useRef, useState } from 'react';
import { startRecording } from '../public/record.js';
import { canRenameSpeaker, ownerName, speakerChannel, speakerName } from '../public/speakers.js';
import { api, json } from './api.js';
import { Brand, Button, Heading, Icon } from './components.jsx';
import { AudioPlayer, LiveSound } from './AudioVisualization.jsx';
import { activeLines } from './audio-utils.js';
import SpeakerStatus from './SpeakerStatus.jsx';
import MeetingChat from './MeetingChat.jsx';
import ActionList from './ActionList.jsx';
import { timedWords, validWords } from '../public/transcript-words.js';

const sharedToken = /^\/share\/([\w-]{32})$/.exec(location.pathname)?.[1];
const sources = { microphone: 'Microphone', tab: 'Browser tab', combined: 'Microphone + tab', practice: 'Practice replay' };
const dates = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const clock = seconds => {
  const n = Math.max(0, Math.floor(seconds || 0));
  return [ ...(n >= 3600 ? [Math.floor(n / 3600)] : []), Math.floor(n / 60) % 60, n % 60 ].map(v => String(v).padStart(2, '0')).join(':');
};
const duration = seconds => seconds >= 60 ? `${Math.floor(seconds / 60)} min` : `${Math.round(seconds)} sec`;
const countLabel = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const taskKey = (id, index) => `vinxa-action:${id}:${index}`;

function Transcript({ meeting, partial = [], live = false, onSeek, onEdit, playbackTime = -1, focusedLine }) {
  const ref = useRef(null);
  const follow = useRef(true);
  useEffect(() => {
    if (live && follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [meeting.lines, partial, live]);
  const lines = [...meeting.lines, ...partial.map(line => ({ ...line, partial: true }))].sort((a, b) => a.start - b.start);
  const active = onSeek ? activeLines(lines, playbackTime, meeting.duration) : [];
  return lines.length ? <ul className="transcript" id={live ? 'live-transcript' : undefined} ref={ref} onScroll={event => {
    const el = event.currentTarget;
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
  }}>{lines.map((line, i) => {
    const end = line.end ?? Math.max(line.start, lines[i + 1]?.start ?? meeting.duration);
    const words = validWords(line.text, line.words, line.start, end);
    const playbackWords = words.length ? words : timedWords(line.text, line.start, end);
    return <li id={`transcript-${meeting.id}-${i}`} key={`${line.start}:${line.speaker}:${i}`} className={[line.partial ? 'partial' : '', active[i] ? 'is-playing' : '', focusedLine === i ? 'is-cited' : ''].join(' ')} aria-current={active[i] ? 'true' : undefined}>
    {onSeek ? <button type="button" className="timestamp" aria-label={`Play from ${clock(line.start)}`} onClick={() => onSeek(line.start)}><time>{clock(line.start)}</time></button> : <time>{clock(line.start)}</time>}<div><div className="speaker-line"><strong>{speakerName(meeting, line.speaker)}</strong>
      {speakerChannel(line.speaker) && <span className="pill channel-pill quiet">{speakerChannel(line.speaker) === 'tab' ? 'Meeting tab' : 'Microphone'}</span>}
      {onEdit && <button type="button" className="edit-line" aria-label={`Edit transcript block ${i + 1}`} onClick={() => onEdit(i)}><Icon name="edit" /></button>}
    </div><p>{onSeek ? playbackWords.map((word, index) => <span key={index}><button type="button" className={'transcript-word ' + (playbackTime >= word.start && playbackTime < word.end ? 'word-playing' : '')}
      aria-label={`Play word ${word.text} at ${word.start.toFixed(2)} seconds${word.approximate ? ' (approximate)' : ''}`}
      title={word.approximate ? 'Approximate audio position' : 'Play from this word'} onClick={() => onSeek(word.start)}>{word.text}</button>{index < playbackWords.length - 1 ? ' ' : ''}</span>) : line.text}</p></div></li>;
  })}</ul> : <p className="muted">{live ? 'Listening for speech…' : 'No speech was transcribed.'}</p>;
}

function MeetingReview({ meeting, editable, rename, editLine, improve, aiEnabled, busy, target }) {
  const player = useRef(null);
  const [time, setTime] = useState(-1);
  const canListen = editable && meeting.hasAudio;
  useEffect(() => {
    if (target?.meetingId !== meeting.id) return;
    document.getElementById(`transcript-${meeting.id}-${target.lineIndexes[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (canListen) player.current?.seek(target.start, true);
  }, [target, meeting.id, canListen]);
  return <div className="detail-col">
    {canListen && <AudioPlayer ref={player} meeting={meeting} onPosition={setTime} />}
    <section className="panel"><div className="section-head"><h2>Transcript</h2>
      {editable && meeting.lines.some(line => canRenameSpeaker(line.speaker)) && <Button className="compact" onClick={rename}>Rename speakers</Button>}
      </div>
      {canListen && <p className="secondary transcript-help">Click a word to listen from there. Corrected or estimated word positions are approximate.</p>}
      {editable && meeting.accuracy?.status === 'complete' && <p className="secondary">Audio accuracy pass complete.{meeting.refinementRetainedLines > 0 ? ' Some blocks kept their live wording because alignment was uncertain.' : ''}</p>}
      {canListen && aiEnabled && meeting.accuracy?.status !== 'complete' && <div className="refinement-status"><p className="secondary">{meeting.accuracy?.message || 'Reprocess the saved audio before refreshing notes.'}</p><Button className="compact" disabled={busy} onClick={improve}>{busy ? 'Processing…' : meeting.accuracy?.status === 'failed' ? 'Retry accuracy pass' : 'Improve transcript'}</Button></div>}
      <Transcript meeting={meeting} playbackTime={time} onEdit={editable && !busy ? editLine : undefined} focusedLine={target?.meetingId === meeting.id ? target.lineIndexes[0] : undefined} onSeek={canListen ? seconds => player.current?.seek(seconds, true) : undefined} />
    </section>
    {editable && <SpeakerStatus diagnostics={meeting.speakerDiagnostics} saved />}
    {meeting.latency != null && <p className="secondary">Estimated live text lag (95th percentile) · {meeting.latency.toFixed(2)} s</p>}
  </div>;
}

function MeetingList({ meetings, open, cards = false, empty = false }) {
  return meetings.length ? <div className={cards ? 'meeting-cards' : 'meeting-list'}>{meetings.map(meeting => {
    const people = [...new Set(meeting.lines.map(line => line.speaker))].map(id => speakerName(meeting, id));
    const actions = meeting.notes?.actions?.length || 0;
    return <button className={'meeting-row ' + (cards ? 'meeting-card' : '')} type="button" key={meeting.id} onClick={() => open(meeting.id)}>
      <div className="meeting-card-heading"><span className={'tile source-' + meeting.source}><Icon name={meeting.source === 'tab' ? 'tab' : meeting.source === 'practice' ? 'play' : 'mic'} /></span>
        <span className="meeting-info"><strong>{meeting.title}</strong><small>{dates.format(new Date(meeting.date))}</small></span>
      </div>
      <p className="meeting-preview">{meeting.notes?.summary || (meeting.lines.length ? 'Transcript saved. Open this meeting to review the conversation.' : 'No speech was transcribed.')}</p>
      <div className="meeting-card-footer"><span className="meeting-people" aria-label={people.join(', ') || 'No speakers detected'}>
        <span className="avatar-stack" aria-hidden="true">{people.slice(0, 3).map((name, i) => <span className="person-avatar" key={i}>{name.split(/\s+/).slice(0, 2).map(part => part[0]).join('')}</span>)}</span>
        {people.length > 0 && <span>{people.length} {people.length === 1 ? 'speaker' : 'speakers'}</span>}
      </span><span className="meeting-duration">{!cards && <span className="meeting-source-label">{sources[meeting.source]}</span>}<Icon name="clock" />{duration(meeting.duration)}</span></div>
      {cards && <div className="meeting-card-meta"><span>{sources[meeting.source]}</span><span>{actions} {actions === 1 ? 'action item' : 'action items'}</span></div>}
    </button>;
  })}</div> : <div className="library-empty"><span className="tile"><Icon name={empty ? 'mic' : 'search'} /></span><h2>{empty ? 'No meetings yet.' : 'No meetings found.'}</h2><p>{empty ? 'Start a recording to keep your transcript, notes, and next steps here.' : 'Try a different title, speaker, or phrase from the conversation.'}</p></div>;
}

function Modal({ title, close, busy, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2 id="dialog-title">{title}</h2>{children}</dialog>;
}

function exportMarkdown(meeting) {
  const escape = value => String(value || '').replace(/[\\`*_{}\[\]<>#|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const text = [`# ${escape(meeting.title)}`, `## Summary\n\n${escape(meeting.notes?.summary)}`,
    '## Decisions\n\n' + (meeting.notes?.decisions || []).map(v => '- ' + escape(v)).join('\n'),
    '## Action items\n\n' + (meeting.notes?.actions || []).map(a => `- [${a.completed ? 'x' : ' '}] ${escape(a.text)} — ${escape(ownerName(meeting, a.owner))}${a.due ? ` · Due: ${escape(a.due)}` : ''}`).join('\n'),
    '## Transcript\n\n' + meeting.lines.map(l => `- ${clock(l.start)} **${escape(speakerName(meeting, l.speaker))}** ${escape(l.text)}`).join('\n')].join('\n\n');
  const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (meeting.title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-') || 'vinxa-notes') + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [inventory, setInventory] = useState([]);
  const [config, setConfig] = useState({ speech: false, ai: false });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [detail, setDetail] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [live, setLive] = useState(null);
  const [done, setDone] = useState({});
  const [chatThreads, setChatThreads] = useState({});
  const [citationTarget, setCitationTarget] = useState(null);
  const run = useRef(null);
  const liveRef = useRef(null);
  const pending = useRef(null);
  const stopping = useRef(false);
  const main = useRef(null);
  const shareField = useRef(null);
  const isReadOnly = Boolean(sharedToken);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (sharedToken) {
          const meeting = await api('/api/shared/' + sharedToken);
          if (active) { setDetail(meeting); setPage('detail'); }
        } else {
          const [settings, meetings] = await Promise.all([api('/api/config'), api('/api/meetings')]);
          if (active) { setConfig(settings); setInventory(meetings); }
        }
      } catch (failure) { if (active) setLoadError(failure.message); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    const unload = event => { if (liveRef.current) { event.preventDefault(); event.returnValue = ''; } };
    const keyboard = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !isReadOnly && !liveRef.current) {
        event.preventDefault(); setError(''); setModal({ type: 'search' });
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('keydown', keyboard);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('keydown', keyboard); };
  }, [isReadOnly]);
  useEffect(() => {
    if (!live || live.phase !== 'recording') return;
    const timer = setInterval(() => {
      if (liveRef.current) updateLive({ duration: (performance.now() - liveRef.current.started) / 1000,
        speakerDiagnostics: run.current?.speakerDiagnostics });
    }, 250);
    return () => clearInterval(timer);
  }, [live?.phase]);

  function updateLive(update) {
    if (!liveRef.current) return;
    const next = { ...liveRef.current, ...update };
    if (next.hostName) next.names = { ...next.names, host: next.hostName };
    liveRef.current = next; setLive(next);
  }
  function navigate(next) {
    if (liveRef.current) { setToast('Finish or save this recording before leaving.'); return; }
    setPage(next);
  }
  function openModal(type, values = {}) { setError(''); setModal({ type, ...values }); }
  async function perform(action) {
    setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(failure.message); setToast(failure.message); }
    finally { setBusy(false); }
  }
  function saveDetail(meeting) {
    setDetail(meeting);
    setInventory(items => [meeting, ...items.filter(item => item.id !== meeting.id)]);
  }
  async function openMeeting(id) {
    await perform(async () => {
      setCitationTarget(null);
      setDetail(await api('/api/meetings/' + id));
      setModal(null); navigate('detail');
    });
  }
  async function openSource(source) {
    if (isReadOnly && detail?.id === source.meetingId) { setCitationTarget({ ...source, request: Date.now() }); return; }
    await perform(async () => {
      setDetail(await api('/api/meetings/' + source.meetingId));
      setCitationTarget({ ...source, request: Date.now() }); setModal(null); navigate('detail');
    });
  }
  function chat(meetingId) {
    const key = meetingId || 'all';
    return <MeetingChat key={key} meetingId={meetingId} enabled={config.ai} messages={chatThreads[key] || []}
      setMessages={update => setChatThreads(threads => ({ ...threads, [key]: typeof update === 'function' ? update(threads[key] || []) : update }))} onSource={openSource} />;
  }
  function activate(recording, values) {
    run.current = recording;
    liveRef.current = { ...values, names: { ...recording.speakerNames, ...(values.hostName ? { host: values.hostName } : {}) },
      identities: recording.speakerIdentities || {}, lines: [], partial: [], duration: 0,
      meetMicState: recording.meetMicState, meetMicReason: recording.meetMicReason, phase: 'recording', started: performance.now() };
    liveRef.current.speakerDiagnostics = recording.speakerDiagnostics;
    stopping.current = false;
    setLive(liveRef.current); setModal(null); setPage('live');
  }
  async function start(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (fields.get('consent') !== 'on') return;
    const source = fields.get('source');
    const hostName = source === 'combined' ? String(fields.get('hostName') || '').trim() : '';
    const followMeet = source === 'combined' && fields.get('followMeet') === 'on';
    const micDetection = fields.get('micDetection') || 'visual';
    await perform(async () => {
      const recording = await startRecording({ source, language: fields.get('language'), personalMic: Boolean(hostName), followMeet, micDetection,
        token: () => api('/api/speech-token', { method: 'POST' }), update: updateLive,
        interrupted: message => void finish(message) });
      activate(recording, { source, title: String(fields.get('title') || '').trim() || 'Untitled meeting', hostName, personalMic: Boolean(hostName), followMeet, micDetection });
    });
  }
  async function finish(message = '') {
    if (!run.current || stopping.current) return;
    stopping.current = true;
    const current = liveRef.current;
    updateLive({ phase: 'saving', message });
    const result = await run.current.stop().catch(() => ({ lines: current.lines, duration: current.duration, latency: null, audio: null }));
    run.current = null;
    const hostName = current.hostName || result.detectedHostName || '';
    pending.current = { result, source: current.source, title: current.title, hostName,
      personalMic: current.personalMic || Boolean(hostName), id: null, audioSaved: false };
    await saveRun();
  }
  async function saveRun() {
    const save = pending.current;
    if (!save) return;
    updateLive({ phase: 'saving' });
    try {
      if (!save.id) {
        const { lines, duration, latency, names, identities, waveform, speakerDiagnostics } = save.result;
        const saved = await api('/api/meetings', json('POST', { source: save.source, title: save.title, hostName: save.hostName,
          personalMic: save.personalMic, lines, duration, latency, names, identities, waveform, speakerDiagnostics }));
        save.id = saved.id;
      }
      if (save.result.audio && !save.audioSaved) {
        await api(`/api/meetings/${save.id}/audio`, { method: 'PUT', body: save.result.audio, headers: { 'Content-Type': 'audio/webm' } });
        save.audioSaved = true;
      }
      if (save.audioSaved && config.ai && !save.accuracyAttempted) {
        updateLive({ savingStep: 'Improving transcript from saved audio…' });
        try { await api(`/api/meetings/${save.id}/refine`, { method: 'POST' }); }
        catch (failure) { setToast(failure.message); }
        save.accuracyAttempted = true;
      }
      updateLive({ savingStep: 'Preparing meeting notes…' });
      let meeting;
      try { meeting = await api(`/api/meetings/${save.id}/notes`, { method: 'POST' }); }
      catch (failure) { setToast(failure.message); meeting = await api(`/api/meetings/${save.id}`); }
      saveDetail(meeting); pending.current = null; liveRef.current = null; setLive(null); setPage('detail');
    } catch (failure) { updateLive({ phase: 'failed', message: failure.message }); }
  }
  function filtered(value = query) {
    const terms = value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return inventory.filter(meeting => {
      if (filter !== 'all' && meeting.source !== filter) return false;
      const text = [meeting.title, ...Object.values(meeting.names || {}), meeting.notes?.summary,
        ...(meeting.notes?.decisions || []), ...(meeting.notes?.actions || []).map(a => a.text), ...meeting.lines.map(l => l.text)].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }
  function isDone(meeting, index) {
    const action = meeting.notes.actions[index];
    if (action.id) return action.completed === true;
    const key = taskKey(meeting.id, index);
    if (key in done) return done[key];
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  }
  const tasks = inventory.flatMap(meeting => (meeting.notes?.actions || []).map((action, index) => ({ meeting, action, index, done: isDone(meeting, index) })));
  async function toggleTask(meeting, index, value) {
    const action = meeting.notes.actions[index];
    if (action.id) {
      const applyCompletion = completed => {
        const patch = item => item?.id === meeting.id ? { ...item, notes: { ...item.notes,
          actions: item.notes.actions.map(task => task.id === action.id ? { ...task, completed } : task) } } : item;
        setInventory(items => items.map(patch)); setDetail(patch);
      };
      applyCompletion(value);
      await perform(async () => {
        try {
          const updated = await api('/api/meetings/' + meeting.id, json('PATCH', { actionId: action.id, completed: value }));
          setInventory(items => items.map(item => item.id === updated.id ? updated : item));
          setDetail(previous => previous?.id === updated.id ? updated : previous);
        } catch (error) { applyCompletion(action.completed === true); throw error; }
      });
    } else {
      const key = taskKey(meeting.id, index);
      setDone(previous => ({ ...previous, [key]: value }));
      try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* Optional storage. */ }
    }
  }
  function taskList(items) {
    return <ActionList items={items} onToggle={toggleTask} onSource={openSource} onEdit={editTask} busy={busy} />;
  }
  function editTask(meeting, index) {
    const action = meeting.notes.actions[index];
    openModal('action', { meeting, index, action, done: isDone(meeting, index) });
  }
  async function refreshNotes(id) {
    try { saveDetail(await api(`/api/meetings/${id}/notes`, { method: 'POST' })); }
    catch (failure) { saveDetail(await api(`/api/meetings/${id}`)); throw failure; }
  }
  async function improveTranscript() {
    await perform(async () => {
      try { saveDetail(await api(`/api/meetings/${detail.id}/refine`, { method: 'POST' })); }
      catch (failure) { saveDetail(await api(`/api/meetings/${detail.id}`)); throw failure; }
      setChatThreads({}); setCitationTarget(null);
      await refreshNotes(detail.id);
    });
  }
  const editable = detail && !isReadOnly;
  const visibleMeetings = filtered().sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title) :
    (new Date(b.date) - new Date(a.date)) * (sort === 'oldest' ? -1 : 1));
  const labels = { overview: 'Overview', meetings: 'All meetings', actions: 'Action items', chat: 'Ask meetings', detail: 'Meeting notes', live: 'Recording' };
  const closeModal = () => { if (!busy) setModal(null); };

  return <>
    <a className="skip" href="#main">Skip to content</a>
    <div className={'layout ' + (isReadOnly ? 'shared-layout' : '')}>
      {!isReadOnly && <aside className="sidebar" aria-label="Workspace navigation">
        <button className="brand" onClick={() => navigate('overview')} aria-label="Vinxa Live overview"><Brand /></button>
        <div className="nav-label">Workspace</div><nav className="nav-group">{[['overview', 'grid'], ['meetings', 'folder'], ['actions', 'list'], ['chat', 'note']].map(([id, glyph]) =>
          <button key={id} type="button" className="nav-link" aria-label={labels[id]} title={labels[id]} aria-current={(page === 'detail' ? 'meetings' : page) === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon name={glyph} /><span>{labels[id]}</span></button>)}</nav>
        <div className="sidebar-bottom"><button className="nav-link" aria-label="Privacy and consent" title="Privacy and consent" onClick={() => openModal('privacy')}><Icon name="shield" /><span>Privacy &amp; consent</span></button>
          <div className="workspace-id"><span className="avatar">V</span><div><strong>Vinxa workspace</strong><small>Personal workspace</small></div></div></div>
      </aside>}
      <div className="workspace"><header className="topbar">{isReadOnly ? <><a className="brand" href="/"><Brand /></a><span className="pill quiet">Read-only notes</span></> : <>
        <div className="breadcrumbs"><span className="crumb-root">Workspace</span><Icon name="chevron" /><span className="crumb-current">{labels[page]}</span></div>
        {page !== 'live' && <div className="top-actions"><button className="search-button" onClick={() => { setFilter('all'); openModal('search'); }}><Icon name="search" />Search meetings <kbd>Ctrl K</kbd></button>
          <Button icon="plus" className="primary top-record" aria-label="New recording" disabled={loading} onClick={() => openModal('record')}>New recording</Button></div>}</>}</header>
        <main className={'page ' + (page === 'overview' ? 'overview-page' : '')} id="main" ref={main} tabIndex={-1} aria-busy={loading}>
          {loading ? <Heading title="Loading workspace…" /> : loadError ? <><Heading title={isReadOnly ? 'Link unavailable' : 'Workspace unavailable'} subtitle={loadError} /><Button onClick={() => location.reload()}>Retry</Button></> : <>
            {page === 'overview' && <>
              <Heading title="Meeting workspace" />
              <section className="stats" aria-label="Workspace statistics">
                {[[inventory.length, 'Saved meetings', 'folder'], [duration(inventory.reduce((sum, m) => sum + m.duration, 0)), 'Captured time', 'clock'], [tasks.filter(t => !t.done).length, 'Open action items', 'list']].map(([value, label, glyph]) =>
                  <div className="stat" key={label}><Icon name={glyph} /><strong>{value}</strong><span>{label}</span></div>)}
              </section><div className="dashboard-grid"><section><div className="section-head"><h2>Recent meetings</h2><Button className="ghost compact" onClick={() => navigate('meetings')}>View all</Button></div><div className="panel recent-meetings"><MeetingList meetings={[...inventory].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 4)} open={openMeeting} empty={!inventory.length} /></div></section>
                <section><div className="section-head"><h2>Open action items <span className="count-label">{tasks.filter(t => !t.done).length}</span></h2><Button className="ghost compact" onClick={() => navigate('actions')}>View all</Button></div><div className="panel follow-up-panel">{taskList(tasks.filter(t => !t.done).slice(0, 4))}</div></section></div>
            </>}
            {page === 'meetings' && <><p className="eyebrow">Your meeting library</p><Heading title="All meetings" subtitle="Every conversation, decision, and next step. In one place." />
              <div className="library-toolbar"><label className="library-search"><Icon name="search" /><input className="input" type="search" aria-label="Search meeting notes" placeholder="Search titles, speakers, or anything discussed…" value={query} onChange={e => setQuery(e.target.value)} /></label>
                <select className="input" aria-label="Audio source" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All sources</option>{Object.entries(sources).filter(([id]) => id !== 'practice' || inventory.some(meeting => meeting.source === id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
                <select className="input" aria-label="Sort meetings" value={sort} onChange={e => setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A–Z</option></select>
                {(query || filter !== 'all') && <Button className="ghost compact" onClick={() => { setQuery(''); setFilter('all'); }}>Clear filters</Button>}
              </div>
              <div className="library-results" role="status">{visibleMeetings.length} saved {visibleMeetings.length === 1 ? 'meeting' : 'meetings'}{query && <span> matching “{query}”</span>}</div>
              <section className="library-section" aria-label="Saved meetings"><MeetingList meetings={visibleMeetings} open={openMeeting} cards empty={!inventory.length && !query && filter === 'all'} /></section>
            </>}
            {page === 'actions' && <><Heading title="Action items" subtitle="Track commitments across your meetings." /><div className="panel">{taskList([...tasks.filter(t => !t.done), ...tasks.filter(t => t.done)])}</div></>}
            {page === 'chat' && <><Heading title="Ask your meetings" subtitle="Find decisions and commitments across your saved transcripts." />{chat()}</>}
            {page === 'detail' && detail && <>
              {!isReadOnly && <button className="back-link no-print" type="button" onClick={() => navigate('meetings')}><Icon name="folder" />Back to meetings</button>}
              <Heading title={detail.title} subtitle={`${dates.format(new Date(detail.date))} · ${sources[detail.source]} · ${duration(detail.duration)}`}>
                {editable && <Button icon="share" disabled={busy} onClick={() => perform(async () => {
                  if (!detail.shared) { openModal('share'); return; }
                  const { path } = await api(`/api/meetings/${detail.id}/share`, { method: 'POST' }); openModal('share', { url: new URL(path, location.origin).href });
                })}>Share</Button>}<Button icon="download" onClick={() => exportMarkdown(detail)}>Markdown</Button><Button onClick={() => window.print()}>Print / PDF</Button>
              </Heading><div className="meeting-overview" aria-label="Meeting at a glance"><span><Icon name="mic" />{countLabel(new Set(detail.lines.map(line => line.speaker)).size, 'speaker')}</span><span><Icon name="check" />{countLabel(detail.notes?.decisions?.length || 0, 'decision')}</span><span><Icon name="list" />{countLabel(detail.notes?.actions?.length || 0, 'action item')}</span></div>
              <div className="detail-grid">
                <div className="detail-col notes-col"><section className="panel summary-panel"><div className="section-head"><h2><Icon name="note" />Summary</h2>{detail.notes && <span className="pill quiet">{detail.notes.method}</span>}</div><p className="summary-text">{detail.notes?.summary || 'The transcript is saved.'}</p>
                  {detail.notesStale && <p className="inline-error" role="status">Transcript updated. {editable ? 'Refresh notes to bring this summary and its action items up to date.' : 'These notes may still reflect the earlier transcript.'}</p>}
                  {editable && detail.lines.length > 0 && <Button disabled={busy} className="ghost compact" onClick={() => perform(async () => saveDetail(await api(`/api/meetings/${detail.id}/notes`, { method: 'POST' })))}>{detail.notes ? 'Refresh notes' : 'Generate notes'}</Button>}</section>
                  <section className="panel decisions-panel"><div className="section-head"><h2><Icon name="check" />Decisions</h2><span className="count-label">{detail.notes?.decisions?.length || 0}</span></div>{detail.notes?.decisions?.length ? <ul className="decision-list">{detail.notes.decisions.map((text, i) => <li key={i}><Icon name="check" /><span>{text}</span></li>)}</ul> : <p className="muted">No decisions found.</p>}</section>
                  <section className="panel meeting-actions-panel"><div className="section-head"><h2><Icon name="list" />Action items</h2><span className="count-label">{detail.notes?.actions?.length || 0}</span></div>{detail.notes?.actions?.length ? <ActionList items={detail.notes.actions.map((action, index) => ({ meeting: detail, action, index, done: isDone(detail, index) }))} onToggle={editable ? toggleTask : undefined} onEdit={editable ? editTask : undefined} onSource={openSource} busy={busy} /> : <p className="muted">No action items found.</p>}</section>
                  {editable && chat(detail.id)}
                  {editable && <div className="heading-actions no-print"><Button icon="edit" onClick={() => openModal('title')}>Edit title</Button><Button icon="trash" className="danger-quiet" onClick={() => openModal('delete')}>Delete recording</Button></div>}</div>
                <MeetingReview key={detail.id} meeting={detail} editable={editable} rename={() => openModal('speakers')} editLine={lineIndex => openModal('transcript', { lineIndex, line: detail.lines[lineIndex], meetingId: detail.id })} improve={improveTranscript} aiEnabled={config.ai} busy={busy} target={citationTarget} /></div>
            </>}
            {page === 'live' && live && <><Heading title={live.title} subtitle={live.followMeet ? 'Google Meet' : sources[live.source]} />
              <div className="panel live-deck"><div className="live-meta"><span className={'pill ' + (live.phase === 'recording' ? 'status-live' : 'quiet')}><span className="dot" />{live.phase === 'saving' ? 'Saving meeting' : live.phase === 'failed' ? 'Save failed' : 'Recording'}</span><span className="timer">{clock(live.duration)}</span>
                {live.followMeet && <span className="pill quiet" role="status">{{ unmuted: 'Meet mic on', muted: 'Meet mic muted' }[live.meetMicState] || 'Meet status unavailable · Vinxa mic paused'}</span>}</div><div className="heading-actions">
                {live.phase === 'recording' && live.source === 'combined' && !live.followMeet && <Button onClick={() => { const paused = !live.micPaused; if (run.current.setMicPaused(paused)) updateLive({ micPaused: paused }); }}>{live.micPaused ? 'Resume Vinxa mic' : 'Pause Vinxa mic'}</Button>}
                {live.phase === 'recording' ? <Button icon="stop" className="danger" onClick={() => finish()}>Stop recording</Button> : live.phase === 'failed' && <Button className="primary" onClick={saveRun}>Retry save</Button>}</div></div>
              <LiveSound recording={run.current} phase={live.phase} />
              {live.followMeet && live.micDetection === 'visual' && <p className="secondary" role="status">Automatic mic detection · {live.meetMicReason || 'Following your Meet microphone button.'} Keep Meet’s bottom toolbar visible.</p>}
              <SpeakerStatus diagnostics={live.speakerDiagnostics} />
              {live.phase === 'saving' && live.savingStep && <p className="secondary" role="status">{live.savingStep}</p>}
              {live.message && <p className="inline-error" role="alert">{live.message}</p>}<section className="panel live-panel"><div className="section-head"><h2>Live transcript</h2></div>{live.names.host && <p className="secondary">Speech from the microphone is labeled <strong>{live.names.host}</strong>.</p>}<Transcript meeting={live} partial={live.partial} live /></section></>}
          </>}
        </main></div>
    </div>
    {modal && <Modal key={modal.type} title={{ record: 'New recording', search: 'Search meetings', privacy: 'Privacy and consent', share: 'Share meeting notes', title: 'Edit meeting title', speakers: 'Rename speakers', transcript: 'Edit transcript', action: 'Edit action item', delete: 'Delete this recording?' }[modal.type]} busy={busy} close={closeModal}>
      {modal.type === 'transcript' && <form onSubmit={event => {
        event.preventDefault(); const text = new FormData(event.currentTarget).get('text');
        void perform(async () => {
          saveDetail(await api(`/api/meetings/${modal.meetingId}`, json('PATCH', { transcriptEdit: { lineIndex: modal.lineIndex, text, expectedText: modal.line.text } })));
          setChatThreads({}); setCitationTarget(null); setModal(null);
          await refreshNotes(modal.meetingId);
        });
      }}><p className="secondary">{speakerName(detail, modal.line.speaker)} · {clock(modal.line.start)}. Notes refresh after saving.</p>
        <label>Transcript text<textarea className="input transcript-editor" name="text" rows="7" maxLength={4000} defaultValue={modal.line.text} required /></label>
        <div className="dialog-actions"><Button disabled={busy} onClick={closeModal}>Cancel</Button><button type="submit" className="button primary" disabled={busy}>Save &amp; refresh notes</button></div></form>}
      {modal.type === 'action' && <form onSubmit={event => {
        event.preventDefault(); const action = Object.fromEntries(new FormData(event.currentTarget));
        void perform(async () => {
          const updated = await api(`/api/meetings/${modal.meeting.id}`, json('PATCH', {
            ...(modal.action.id ? { actionId: modal.action.id } : { actionIndex: modal.index }), action,
            ...(!modal.action.id ? { completed: modal.done } : {}),
            expectedAction: [modal.action.text, modal.action.owner, modal.action.due || ''],
          }));
          setInventory(items => items.map(item => item.id === updated.id ? updated : item));
          setDetail(previous => previous?.id === updated.id ? updated : previous); setModal(null);
        });
      }}><label>Task<textarea className="input" name="text" rows="3" maxLength={1000} defaultValue={modal.action.text} required /></label>
        <label>Owner<input className="input" name="owner" list="action-owners" maxLength={70} defaultValue={modal.action.owner ? ownerName(modal.meeting, modal.action.owner) : ''} placeholder="Unassigned" /></label>
        <datalist id="action-owners">{[...new Set(modal.meeting.lines.map(line => line.speaker))].map(id => <option key={id} value={speakerName(modal.meeting, id)} />)}</datalist>
        <label>Deadline<input className="input" name="due" maxLength={120} defaultValue={modal.action.due || ''} placeholder="e.g. Friday or 2026-12-11" /></label>
        <p className="secondary">Your task edits are kept when meeting notes are refreshed.</p><div className="dialog-actions"><Button disabled={busy} onClick={closeModal}>Cancel</Button><button className="button primary" type="submit" disabled={busy}>Save action item</button></div></form>}
      {modal.type === 'record' && <form onSubmit={start}>
        <label>Meeting title<input className="input" name="title" maxLength={120} placeholder="Untitled meeting" /></label>
        <label>Audio source<select className="input" name="source" value={modal.source || 'combined'} disabled={busy} onChange={e => setModal({ ...modal, source: e.target.value })}><option value="combined">Microphone + meeting tab</option><option value="microphone">Microphone only</option><option value="tab">Meeting tab only</option></select></label>
        {(modal.source || 'combined') !== 'microphone' && <p className="field-hint">Select a browser tab with Share tab audio enabled. Use headphones to reduce echo.</p>}
        {(modal.source || 'combined') === 'combined' && <><label>Your display name (optional)<input className="input" name="hostName" maxLength={70} placeholder="Leave empty for a shared microphone" /></label><label className="check-label"><input name="followMeet" type="checkbox" disabled={busy} checked={modal.followMeet === true} onChange={event => setModal({ ...modal, followMeet: event.target.checked })} />Follow Google Meet mute</label>
          {modal.followMeet && <label>Mic detection<select aria-label="Mic detection" className="input" name="micDetection" disabled={busy} value={modal.micDetection || 'visual'} onChange={event => setModal({ ...modal, micDetection: event.target.value })}><option value="visual">Automatic visual detection · no extension</option><option value="extension">Companion extension · mute and speaker names</option></select></label>}
          <p className="field-hint" role="status">{modal.followMeet ? modal.micDetection === 'extension' ? 'Meet connection is checked after you select the shared tab. During recording, check that participants and their speaking indicators appear under Speaker naming.' : 'Your mic button is detected automatically from the shared Meet tab. Keep the bottom toolbar visible. Images stay in this browser; speakers use generic labels. Uncertain detection pauses your mic.' : 'Automatic Meet names are off. Your display name labels only your microphone; remote voices will use anonymous speaker labels.'}</p></>}
        {modal.source === 'tab' && <p className="field-hint">Tab-only recordings use anonymous speaker labels. For Google Meet participant names, select Microphone + meeting tab and enable the Meet option.</p>}
        <label>Language<select className="input" name="language" aria-label="Language" defaultValue="en-IN"><option value="en-IN">English (India)</option><option value="multi">English and Hindi</option></select></label>
        {config.ai && <p className="field-hint">After recording, saved audio is sent to OpenAI to improve the transcript before generating notes.</p>}
        <label className="check-label"><input name="consent" type="checkbox" required />Everyone being recorded has agreed.</label>
        {!config.speech && <p className="inline-error">Add your Deepgram key and restart the server to enable live recording.</p>}
        <div className="dialog-actions"><Button disabled={busy} onClick={closeModal}>Cancel</Button><button className="button primary" type="submit" disabled={busy || !config.speech}>{busy ? 'Connecting…' : 'Start recording'}</button></div>
      </form>}
      {modal.type === 'search' && <><input autoFocus className="input" type="search" placeholder="Search transcripts, summaries, or titles" aria-label="Search meetings" value={modal.query || ''} onChange={e => setModal({ ...modal, query: e.target.value })} /><div className="panel"><MeetingList meetings={filtered(modal.query || '').slice(0, 6)} open={openMeeting} /></div><div className="dialog-actions"><Button onClick={closeModal}>Close</Button></div></>}
      {modal.type === 'privacy' && <><p>Confirm everyone agrees before recording. Audio is sent to Deepgram for live transcription. When configured, saved audio is sent to OpenAI for a post-recording accuracy pass; transcripts are sent for meeting notes, search embeddings, and answers to your questions.</p><p>Meetings, audio, original transcripts, and cached search indexes are stored in this workspace. Anyone with a share link can read its current notes and transcript until the link is revoked or the meeting is deleted. Shared links do not include audio, original transcript backups, or owner chat.</p><p>Deleting a meeting removes its audio, transcript, notes, and search index and clears the current chat history. Exported copies and provider retention are separate.</p><div className="dialog-actions"><Button onClick={closeModal}>Done</Button></div></>}
      {modal.type === 'share' && <><p>Anyone with the link can read the notes and transcript.</p>{modal.url && <label>Read-only link<input className="input" readOnly ref={shareField} value={modal.url} /></label>}<div className="dialog-actions">
        {modal.url ? <><Button disabled={busy} className="danger-quiet" onClick={() => perform(async () => { await api(`/api/meetings/${detail.id}/share`, { method: 'DELETE' }); saveDetail({ ...detail, shared: false }); setModal(null); setToast('Share link revoked.'); })}>Revoke link</Button>
          <Button onClick={() => perform(async () => { shareField.current.select(); try { await navigator.clipboard.writeText(modal.url); setToast('Link copied.'); } catch { setToast('Link selected. Copy it from the field.'); } })}>Copy link</Button></> : <Button disabled={busy} className="primary" onClick={() => perform(async () => { const { path } = await api(`/api/meetings/${detail.id}/share`, { method: 'POST' }); saveDetail({ ...detail, shared: true }); setModal({ type: 'share', url: new URL(path, location.origin).href }); })}>Create read-only link</Button>}
        <Button disabled={busy} onClick={closeModal}>Done</Button></div></>}
      {['title', 'speakers'].includes(modal.type) && <form onSubmit={event => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); void perform(async () => { saveDetail(await api('/api/meetings/' + detail.id, json('PATCH', modal.type === 'title' ? values : { names: values }))); setModal(null); }); }}>
        {modal.type === 'title' ? <label>Meeting title<input className="input" name="title" maxLength={120} defaultValue={detail.title} required /></label> : [...new Set(detail.lines.map(l => l.speaker))].filter(canRenameSpeaker).map(id => <label key={id}>{speakerName({ names: {} }, id)}<input className="input" name={id} maxLength={70} defaultValue={detail.names[id] || ''} placeholder="Participant name" /></label>)}
        <div className="dialog-actions"><Button disabled={busy} onClick={closeModal}>Cancel</Button><button className="button primary" disabled={busy} type="submit">Save changes</button></div></form>}
      {modal.type === 'delete' && <><p>This permanently removes the saved audio, transcript, notes, and any read-only link.</p><div className="dialog-actions"><Button disabled={busy} onClick={closeModal}>Cancel</Button><Button disabled={busy} className="danger" onClick={() => perform(async () => {
        await api('/api/meetings/' + detail.id, { method: 'DELETE' });
        (detail.notes?.actions || []).forEach((_, i) => { try { localStorage.removeItem(taskKey(detail.id, i)); } catch { /* Optional storage. */ } });
        setInventory(items => items.filter(item => item.id !== detail.id)); setDetail(null); setModal(null); setPage('meetings'); setToast('Meeting deleted.');
        setChatThreads({}); setCitationTarget(null);
      })}>Delete permanently</Button></div></>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </Modal>}
    <div className="toast" role="status" aria-live="polite">{toast}</div>
  </>;
}
