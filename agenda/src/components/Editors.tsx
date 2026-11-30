import { useEffect, useState } from 'react';
import { addDays, addMinutes, format, parse } from 'date-fns';
import type { CalEvent, Task } from '../types';
import { eventEnd, eventStart, toISO } from '../lib/time';

function Modal({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Sluiten">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const COLORS = ['', '#ef4444', '#f59e0b', '#10b981', '#0ea5e9', '#8b5cf6', '#ec4899', '#64748b'];

export interface EventDraft extends Omit<CalEvent, 'id' | 'updatedAt'> {
  id?: string;
}

export function EventEditor({
  draft,
  linkedTask,
  onSave,
  onDelete,
  onClose,
  onToggleTask,
}: {
  draft: EventDraft;
  linkedTask?: Task;
  onSave(d: EventDraft): void;
  onDelete?(): void;
  onClose(): void;
  onToggleTask?(): void;
}) {
  const s0 = eventStart(draft);
  const e0 = eventEnd(draft);
  const [title, setTitle] = useState(draft.title);
  const [date, setDate] = useState(format(s0, 'yyyy-MM-dd'));
  const [start, setStart] = useState(format(s0, 'HH:mm'));
  const [end, setEnd] = useState(format(draft.allDay ? addMinutes(s0, 60) : e0, 'HH:mm'));
  const [endDate, setEndDate] = useState(format(draft.allDay ? addDays(e0, -1) : e0, 'yyyy-MM-dd'));
  const [allDay, setAllDay] = useState(draft.allDay);
  const [location, setLocation] = useState(draft.location ?? '');
  const [notes, setNotes] = useState(draft.notes ?? '');
  const [color, setColor] = useState(draft.color ?? '');
  const [error, setError] = useState('');
  const ro = !!draft.readOnly;

  const save = () => {
    if (!title.trim()) return setError('Geef het een titel');
    let out: EventDraft;
    if (allDay) {
      const sd = parse(date, 'yyyy-MM-dd', new Date());
      let ed = parse(endDate || date, 'yyyy-MM-dd', new Date());
      if (!(ed >= sd)) ed = sd;
      out = { ...draft, title: title.trim(), allDay: true, start: format(sd, 'yyyy-MM-dd'), end: format(addDays(ed, 1), 'yyyy-MM-dd') };
    } else {
      const sd = parse(`${date} ${start}`, 'yyyy-MM-dd HH:mm', new Date());
      let ed = parse(`${endDate || date} ${end}`, 'yyyy-MM-dd HH:mm', new Date());
      if (!Number.isFinite(sd.getTime())) return setError('Ongeldige begintijd');
      if (!Number.isFinite(ed.getTime())) return setError('Ongeldige eindtijd');
      if (ed <= sd) {
        // Eind vóór begin → waarschijnlijk over middernacht of vergissing: 1 uur
        ed = endDate === date && end < start ? addDays(ed, 1) : addMinutes(sd, 60);
      }
      out = { ...draft, title: title.trim(), allDay: false, start: toISO(sd), end: toISO(ed) };
    }
    out.location = location.trim() || undefined;
    out.notes = notes.trim() || undefined;
    out.color = color || undefined;
    onSave(out);
  };

  return (
    <Modal title={draft.id ? (ro ? 'Afspraak' : 'Afspraak bewerken') : 'Nieuwe afspraak'} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ro) save();
        }}
      >
        {ro && <p className="note">Dit is een uitnodiging van iemand anders; je kunt hem hier niet wijzigen.</p>}
        <input className="big" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titel" autoFocus={!draft.id} disabled={ro} />
        <label className="row">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} disabled={ro} /> Hele dag
        </label>
        <div className="row2">
          <label>
            Datum
            <input type="date" value={date} onChange={(e) => {
              const old = date;
              setDate(e.target.value);
              if (endDate === old) setEndDate(e.target.value);
            }} disabled={ro} />
          </label>
          {!allDay && (
            <>
              <label>
                Van
                <input type="time" step={300} value={start} onChange={(e) => {
                  // Duur behouden bij wijzigen begintijd
                  const os = parse(start, 'HH:mm', new Date());
                  const oe = parse(end, 'HH:mm', new Date());
                  const ns = parse(e.target.value, 'HH:mm', new Date());
                  setStart(e.target.value);
                  if (Number.isFinite(ns.getTime()) && oe > os) setEnd(format(addMinutes(ns, (oe.getTime() - os.getTime()) / 60000), 'HH:mm'));
                }} disabled={ro} />
              </label>
              <label>
                Tot
                <input type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} disabled={ro} />
              </label>
            </>
          )}
        </div>
        {(allDay || endDate !== date) && (
          <label>
            Einddatum
            <input type="date" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} disabled={ro} />
          </label>
        )}
        <label>
          Locatie
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Optioneel" disabled={ro} />
        </label>
        <label>
          Notities
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={ro} />
        </label>
        {!ro && (
          <div className="colors">
            {COLORS.map((c) => (
              <button
                type="button"
                key={c || 'default'}
                className={`swatch ${color === c ? 'sel' : ''}`}
                style={{ background: c || 'var(--accent)' }}
                onClick={() => setColor(c)}
                aria-label={c ? `Kleur ${c}` : 'Standaardkleur'}
              />
            ))}
          </div>
        )}
        {linkedTask && (
          <label className="row linked">
            <input type="checkbox" checked={linkedTask.done} onChange={onToggleTask} /> Taak afgerond: {linkedTask.title}
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          {onDelete && !ro && (
            <button type="button" className="btn danger" onClick={onDelete}>
              Verwijderen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {ro ? 'Sluiten' : 'Annuleren'}
          </button>
          {!ro && (
            <button type="submit" className="btn primary">
              Opslaan
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

export function TaskEditor({
  task,
  onSave,
  onDelete,
  onClose,
  onSchedule,
}: {
  task: Partial<Task> & { title: string };
  onSave(t: Partial<Task> & { title: string }): void;
  onDelete?(): void;
  onClose(): void;
  onSchedule?(): void;
}) {
  const [title, setTitle] = useState(task.title);
  const [due, setDue] = useState(task.due ?? '');
  const [dur, setDur] = useState(String(task.durationMin ?? 30));
  const [notes, setNotes] = useState(task.notes ?? '');
  return (
    <Modal title={task.id ? 'Taak bewerken' : 'Nieuwe taak'} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          const d = Math.min(600, Math.max(5, parseInt(dur, 10) || 30));
          onSave({ ...task, title: title.trim(), due: due || undefined, durationMin: d, notes: notes.trim() || undefined });
        }}
      >
        <input className="big" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Wat moet er gebeuren?" autoFocus={!task.id} />
        <div className="row2">
          <label>
            Deadline
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label>
            Duur (min)
            <input type="number" min={5} max={600} step={5} value={dur} onChange={(e) => setDur(e.target.value)} />
          </label>
        </div>
        <label>
          Notities
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="actions">
          {onDelete && (
            <button type="button" className="btn danger" onClick={onDelete}>
              Verwijderen
            </button>
          )}
          {onSchedule && (
            <button type="button" className="btn" onClick={onSchedule}>
              Inplannen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Annuleren
          </button>
          <button type="submit" className="btn primary">
            Opslaan
          </button>
        </div>
      </form>
    </Modal>
  );
}
