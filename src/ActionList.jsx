import { ownerName } from '../public/speakers.js';
import { formatTime } from './audio-utils.js';
import { Icon } from './components.jsx';

export default function ActionList({ items, onToggle, onSource, onEdit, busy = false }) {
  if (!items.length) return <p className="empty">No action items yet.</p>;
  return items.map(({ meeting, action, index, done }) => <div key={meeting.id + ':' + (action.id || index)} className={'action-row ' + (done ? 'done' : '')}>
    {onToggle && <input type="checkbox" aria-label={action.text} checked={done} disabled={busy} onChange={event => onToggle(meeting, index, event.target.checked)} />}
    <div className="action-content"><strong>{action.text}</strong><p>{ownerName(meeting, action.owner)} · {meeting.title}</p>
      <p>{action.due ? `Due: ${action.due}` : 'No deadline stated'}{!onToggle && done ? ' · Completed' : ''}</p>
      {action.sourceLines?.length > 0 && onSource && <button className="action-source" type="button" onClick={() => {
        const lineIndex = action.sourceLines[0];
        onSource({ meetingId: meeting.id, title: meeting.title, lineIndexes: [lineIndex], start: meeting.lines[lineIndex]?.start || 0 });
      }}>View source · {formatTime(meeting.lines[action.sourceLines[0]]?.start)}</button>}
    </div>
    {onEdit && <button type="button" className="edit-line" aria-label={`Edit action item: ${action.text}`} disabled={busy} onClick={() => onEdit(meeting, index)}><Icon name="edit" /></button>}
  </div>);
}
