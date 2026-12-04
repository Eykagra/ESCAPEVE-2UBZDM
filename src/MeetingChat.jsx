import { useEffect, useRef, useState } from 'react';
import { api, json } from './api.js';
import { Button, Icon } from './components.jsx';
import { formatTime } from './audio-utils.js';

export default function MeetingChat({ meetingId, enabled, messages, setMessages, onSource }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(null);
  const mounted = useRef(true);
  const log = useRef(null);
  const input = useRef(null);
  const workspace = !meetingId;
  const empty = !messages.length;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages, busy]);
  async function submit(event) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy || !enabled) return;
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    const id = crypto.randomUUID();
    setMessages(items => [...items, { id, role: 'user', content: question }]);
    setDraft(''); setError(''); setBusy(true);
    controller.current = new AbortController();
    try {
      const answer = await api('/api/chat', { ...json('POST', { question, ...(meetingId ? { meetingId } : {}), history }), signal: controller.current.signal });
      if (mounted.current) setMessages(items => [...items, { ...answer, id: crypto.randomUUID(), role: 'assistant', content: answer.answer }]);
    } catch (failure) {
      if (mounted.current && failure.name !== 'AbortError') {
        setError(failure.message); setDraft(question); setMessages(items => items.filter(item => item.id !== id));
      }
    } finally { if (mounted.current) setBusy(false); }
  }
  return <section className={'panel meeting-chat no-print ' + (workspace ? 'workspace-chat ' + (empty ? 'is-empty' : 'has-messages') : '')} aria-label={meetingId ? 'Chat with this transcript' : 'Chat with all transcripts'}>
    {workspace ? <div className="chat-toolbar"><span><Icon name="note" />All saved meetings</span>{!empty && <Button className="ghost compact" disabled={busy} onClick={() => { setMessages([]); setError(''); }}>Clear chat</Button>}</div> : <><div className="section-head"><h2>Ask this meeting</h2><Button className="ghost compact" disabled={busy || empty} onClick={() => { setMessages([]); setError(''); }}>Clear chat</Button></div><p className="secondary">Answers from this transcript, with links to the exact moment.</p></>}
    {workspace && empty && <div className="chat-welcome"><span className="chat-welcome-mark"><Icon name="note" /></span><h1>What would you like to revisit?</h1><p>Find the decisions, commitments, and details<br className="desktop-break" /> from your meetings. Every answer links back to its source.</p></div>}
    {!enabled && <p className="inline-error">Add OPENAI_API_KEY to .env and restart the server to enable transcript chat.</p>}
    <div className="chat-log" ref={log} role="log" aria-label="Transcript conversation" aria-live="polite" aria-busy={busy}>
      {!workspace && empty && <p className="chat-empty">Ask “What did we decide?” or “Who is handling testing, and when is it due?” Answers stay grounded in what was recorded.</p>}
      {messages.map(message => <article key={message.id} className={'chat-message ' + message.role}>
        <strong>{message.role === 'user' ? 'You' : 'Vinxa'}</strong><p>{message.content}</p>
        {message.citations?.length > 0 && <div className="chat-sources" aria-label="Answer sources">{message.citations.map((source, i) => <button type="button" key={`${source.meetingId}:${source.start}:${i}`} onClick={() => onSource(source)} className="chat-source">
          <strong>{source.title} · {formatTime(source.start)}</strong><span>{source.excerpt}</span></button>)}</div>}
        {message.retrieval && <small className="secondary">{message.retrieval}</small>}
      </article>)}
      {busy && <p className="secondary" role="status">Finding relevant passages and preparing an answer…</p>}
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="chat-composer-wrap"><form className="chat-form" onSubmit={submit}>
      <label className="visually-hidden" htmlFor={'chat-question-' + (meetingId || 'all')}>Ask about transcripts</label>
      <textarea ref={input} id={'chat-question-' + (meetingId || 'all')} className="input" rows="2" maxLength={1200} value={draft} disabled={!enabled || busy}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form.requestSubmit();
        }} placeholder="Ask about decisions, deadlines, or commitments…" />
      <button className="button primary" aria-label={busy ? 'Answering…' : 'Send'} type="submit" disabled={!enabled || busy || !draft.trim()}><span>{busy ? 'Answering…' : 'Send'}</span><svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
    </form>
    {workspace && empty && <div className="chat-suggestions" aria-label="Suggested questions">{[
      ['Decisions', 'What decisions did we make in our recent meetings?', 'check'],
      ['Action items', 'What are the open action items and who owns them?', 'list'],
      ['Deadlines', 'What deadlines did we agree on?', 'clock'],
    ].map(([label, question, icon]) => <button key={label} type="button" disabled={!enabled || busy} onClick={() => { setDraft(question); input.current?.focus(); }}><Icon name={icon} />{label}</button>)}</div>}
    <p className="chat-composer-hint">{workspace ? 'Answers use your saved transcripts. ' : ''}Enter to send · Shift + Enter for a new line</p>
    </div>
  </section>;
}
