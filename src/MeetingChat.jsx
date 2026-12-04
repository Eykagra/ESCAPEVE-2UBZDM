import { useEffect, useRef, useState } from 'react';
import { api, json } from './api.js';
import { Button } from './components.jsx';
import { formatTime } from './audio-utils.js';

export default function MeetingChat({ meetingId, enabled, messages, setMessages, onSource }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(null);
  const mounted = useRef(true);
  const log = useRef(null);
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
  return <section className="panel meeting-chat no-print" aria-label={meetingId ? 'Chat with this transcript' : 'Chat with all transcripts'}>
    <div className="section-head"><h2>{meetingId ? 'Ask this meeting' : 'Ask your meetings'}</h2><Button className="ghost compact" disabled={busy || !messages.length} onClick={() => { setMessages([]); setError(''); }}>Clear chat</Button></div>
    <p className="secondary">{meetingId ? 'Answers use this saved transcript.' : 'Search across your saved transcripts.'} Sources link to the exact moment. Chat history lasts while this page is open.</p>
    {!enabled && <p className="inline-error">Add OPENAI_API_KEY to .env and restart the server to enable transcript chat.</p>}
    <div className="chat-log" ref={log} role="log" aria-label="Transcript conversation" aria-live="polite" aria-busy={busy}>
      {!messages.length && <p className="chat-empty">Ask “What did we decide?” or “Who is handling testing, and when is it due?” Answers stay grounded in what was recorded.</p>}
      {messages.map(message => <article key={message.id} className={'chat-message ' + message.role}>
        <strong>{message.role === 'user' ? 'You' : 'Vinxa'}</strong><p>{message.content}</p>
        {message.citations?.length > 0 && <div className="chat-sources" aria-label="Answer sources">{message.citations.map((source, i) => <button type="button" key={`${source.meetingId}:${source.start}:${i}`} onClick={() => onSource(source)} className="chat-source">
          <strong>{source.title} · {formatTime(source.start)}</strong><span>{source.excerpt}</span></button>)}</div>}
        {message.retrieval && <small className="secondary">{message.retrieval}</small>}
      </article>)}
      {busy && <p className="secondary" role="status">Finding relevant passages and preparing an answer…</p>}
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <form className="chat-form" onSubmit={submit}>
      <label className="visually-hidden" htmlFor={'chat-question-' + (meetingId || 'all')}>Ask about transcripts</label>
      <textarea id={'chat-question-' + (meetingId || 'all')} className="input" rows="2" maxLength={1200} value={draft} disabled={!enabled || busy}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form.requestSubmit();
        }} placeholder="Ask about decisions, deadlines, or commitments…" />
      <button className="button primary" type="submit" disabled={!enabled || busy || !draft.trim()}>{busy ? 'Answering…' : 'Send'}</button>
    </form>
  </section>;
}
