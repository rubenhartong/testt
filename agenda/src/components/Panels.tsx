import { useMemo, useRef, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { nl } from 'date-fns/locale';
import type { CalEvent, Message, Suggestion, Task } from '../types';
import { useStore } from '../lib/store';
import { pointerDownDrag, useDrag } from '../lib/drag';
import { dayKey, eventEnd, fromDayKey } from '../lib/time';

/* ------------------------------ Taken ------------------------------ */

export function TaskPanel({
  tasks,
  events,
  onOpen,
  onToggle,
  onAutoSchedule,
  onNew,
}: {
  tasks: Task[];
  events: CalEvent[];
  onOpen(t: Task): void;
  onToggle(t: Task): void;
  onAutoSchedule(t: Task): void;
  onNew(): void;
}) {
  const [showDone, setShowDone] = useState(false);
  const hover = useDrag((s) => s.target?.kind === 'tasks');
  const today = dayKey(new Date());
  const scheduled = useMemo(() => {
    const m = new Map<string, CalEvent>();
    const now = new Date();
    for (const e of events) if (e.taskId && eventEnd(e) > now) m.set(e.taskId, e);
    return m;
  }, [events]);

  const groups = useMemo(() => {
    const open = tasks.filter((t) => !t.done);
    const by = (f: (t: Task) => boolean) => open.filter(f).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '') || a.updatedAt - b.updatedAt);
    return [
      { name: 'Over tijd', cls: 'overdue', items: by((t) => !!t.due && t.due < today) },
      { name: 'Vandaag', cls: '', items: by((t) => t.due === today) },
      { name: 'Binnenkort', cls: '', items: by((t) => !!t.due && t.due > today) },
      { name: 'Ooit', cls: '', items: by((t) => !t.due) },
    ];
  }, [tasks, today]);
  const done = tasks.filter((t) => t.done).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);

  const row = (t: Task) => {
    const sch = scheduled.get(t.id);
    return (
      <li
        key={t.id}
        className={`task-row ${t.done ? 'done' : ''}`}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          pointerDownDrag(e, () => (t.done ? null : { type: 'task', id: t.id, durationMin: t.durationMin || 30, title: t.title }), () => onOpen(t));
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <button className={`check ${t.done ? 'on' : ''}`} onClick={() => onToggle(t)} aria-label={t.done ? 'Markeer als open' : 'Markeer als gedaan'}>
          {t.done ? '✓' : ''}
        </button>
        <div className="task-main">
          <div className="task-title">{t.title}</div>
          <div className="task-meta">
            {t.due && <span className={t.due < today && !t.done ? 'overdue' : ''}>{format(fromDayKey(t.due), 'EEE d MMM', { locale: nl })}</span>}
            {sch && <span className="sched">📅 {format(new Date(sch.start), 'EEE HH:mm', { locale: nl })}</span>}
            <span>{t.durationMin} min</span>
          </div>
        </div>
        {!t.done && !sch && (
          <button className="btn small" onClick={() => onAutoSchedule(t)} title="Zoek automatisch een vrij moment">
            Inplannen
          </button>
        )}
        <span className="grip" aria-hidden>
          ⋮⋮
        </span>
      </li>
    );
  };

  return (
    <section className={`panel tasks ${hover ? 'drop-hover' : ''}`} data-droptasks>
      <header className="panel-head">
        <h2>Taken</h2>
        <button className="btn small" onClick={onNew}>
          + Taak
        </button>
      </header>
      <p className="hint">Sleep een taak naar de agenda om er tijd voor te blokken{matchMedia?.('(pointer: coarse)').matches ? ' (houd even vast)' : ''}.</p>
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <div key={g.name} className={`task-group ${g.cls}`}>
              <h3>
                {g.name} <span className="count">{g.items.length}</span>
              </h3>
              <ul>{g.items.map(row)}</ul>
            </div>
          ),
      )}
      {groups.every((g) => !g.items.length) && <p className="empty">Geen open taken. Lekker bezig! 🎉</p>}
      {done.length > 0 && (
        <div className="task-group">
          <button className="link" onClick={() => setShowDone(!showDone)}>
            {showDone ? 'Verberg' : 'Toon'} afgerond ({done.length})
          </button>
          {showDone && <ul>{done.map(row)}</ul>}
        </div>
      )}
    </section>
  );
}

/* --------------------------- Voorstellen --------------------------- */

const KIND_ICON: Record<Suggestion['kind'], string> = {
  event: '📅', task: '✅', 'schedule-task': '⏱️', break: '☕', prep: '📝', travel: '🚗', warning: '⚠️',
};

export function SuggestionsPanel({
  suggestions,
  onAccept,
  onDismiss,
  onAnalyze,
  analyzing,
  canAnalyze,
}: {
  suggestions: Suggestion[];
  onAccept(s: Suggestion): void;
  onDismiss(s: Suggestion): void;
  onAnalyze(): void;
  analyzing: boolean;
  canAnalyze: boolean;
}) {
  return (
    <section className="panel suggestions">
      <header className="panel-head">
        <h2>Voorstellen</h2>
        {canAnalyze && (
          <button className="btn small" onClick={onAnalyze} disabled={analyzing} title="Laat Claude je berichten doorlezen">
            {analyzing ? 'Bezig…' : '✨ Slim analyseren'}
          </button>
        )}
      </header>
      {suggestions.length === 0 && <p className="empty">Geen voorstellen op dit moment. Ik houd je agenda, taken en berichten in de gaten.</p>}
      <ul className="sugg-list">
        {suggestions.map((s) => (
          <li key={s.id} className={`sugg ${s.kind}`}>
            <div className="sugg-icon">{KIND_ICON[s.kind]}</div>
            <div className="sugg-body">
              <div className="sugg-title">{s.title}</div>
              <div className="sugg-reason">{s.reason}</div>
              {s.event && !s.event.allDay && s.kind !== 'schedule-task' && (
                <div className="sugg-when">{format(new Date(s.event.start), "EEEE d MMM 'om' HH:mm", { locale: nl })}</div>
              )}
              {s.task?.due && <div className="sugg-when">Deadline {format(fromDayKey(s.task.due), 'EEEE d MMM', { locale: nl })}</div>}
              <div className="sugg-source">{s.source}</div>
            </div>
            <div className="sugg-actions">
              {s.kind !== 'warning' && (
                <button className="btn small primary" onClick={() => onAccept(s)}>
                  {s.kind === 'task' || s.kind === 'prep' ? 'Taak maken' : 'Inplannen'}
                </button>
              )}
              <button className="btn small ghost" onClick={() => onDismiss(s)}>
                {s.kind === 'warning' ? 'Oké' : 'Nee'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ----------------------------- Berichten ----------------------------- */

export function InboxPanel({ messages, onPaste, onRemove, onRefresh, gmail }: { messages: Message[]; onPaste(text: string): void; onRemove(id: string): void; onRefresh(): void; gmail: boolean }) {
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  return (
    <section className="panel inbox">
      <header className="panel-head">
        <h2>Berichten</h2>
        {gmail && (
          <button className="btn small" onClick={onRefresh}>
            Gmail verversen
          </button>
        )}
      </header>
      <p className="hint">
        Plak hier een WhatsApp-bericht, sms of mail. Op je telefoon kun je ook <b>Delen → Agenda</b> gebruiken (na “Zet op beginscherm”). Ik haal er afspraken en taken uit.
      </p>
      <form
        className="paste"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) {
            onPaste(text.trim());
            setText('');
          }
        }}
      >
        <textarea ref={ta} rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Bijv. “Zullen we donderdag om 19:00 eten bij Luigi?”" />
        <div className="actions">
          {'clipboard' in navigator && (
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                try {
                  const t = await navigator.clipboard.readText();
                  if (t) setText(t);
                } catch {
                  ta.current?.focus();
                }
              }}
            >
              Plakken
            </button>
          )}
          <span className="spacer" />
          <button className="btn small primary" disabled={!text.trim()}>
            Analyseren
          </button>
        </div>
      </form>
      <ul className="msg-list">
        {messages.slice(0, 50).map((m) => (
          <li key={m.id} className="msg">
            <div className="msg-head">
              <span className="msg-src">{m.source === 'gmail' ? '✉️' : '💬'}</span>
              <strong>{m.from || (m.source === 'gmail' ? 'Mail' : 'Bericht')}</strong>
              <span className="muted">{formatDistanceToNow(new Date(m.date), { locale: nl, addSuffix: true })}</span>
              <button className="icon-btn small" onClick={() => onRemove(m.id)} aria-label="Verwijder bericht">
                ✕
              </button>
            </div>
            <div className="msg-text">{m.text.slice(0, 240)}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------------------- Instellingen ---------------------------- */

export function SettingsPanel({ connected, onConnect, onDisconnect, onSync }: { connected: boolean; onConnect(): void; onDisconnect(): void; onSync(): void }) {
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const sync = useStore((s) => s.sync);
  const outbox = useStore((s) => s.outbox);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  const exportData = () => {
    const s = useStore.getState();
    const blob = new Blob([JSON.stringify({ version: 1, events: s.events, tasks: s.tasks }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `agenda-backup-${dayKey(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importData = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.events) || !Array.isArray(data.tasks)) throw new Error('Onbekend bestand');
      const st = useStore.getState();
      let n = 0;
      const haveE = new Set(st.events.map((e) => e.id));
      const haveT = new Set(st.tasks.map((t) => t.id));
      for (const e of data.events) if (e?.title && e?.start && !haveE.has(e.id)) { const { id: _i, updatedAt: _u, googleId: _g, ...rest } = e; st.addEvent(rest); n++; }
      for (const t of data.tasks) if (t?.title && !haveT.has(t.id)) { const { id: _i, updatedAt: _u, googleId: _g, ...rest } = t; st.addTask(rest); n++; }
      setMsg(`${n} items geïmporteerd`);
    } catch (err: any) {
      setMsg('Importeren mislukt: ' + (err?.message ?? err));
    }
  };

  return (
    <section className="panel settings">
      <header className="panel-head">
        <h2>Instellingen</h2>
      </header>

      <h3>Google</h3>
      <p className="hint">
        Koppel je Google Agenda, Google Taken en (optioneel) Gmail. Je hebt een eigen OAuth Client ID nodig; zie de README voor de 5 stappen.
      </p>
      <label>
        Google OAuth Client ID
        <input value={settings.googleClientId} onChange={(e) => setSettings({ googleClientId: e.target.value.trim() })} placeholder="1234-abc.apps.googleusercontent.com" />
      </label>
      <label className="row">
        <input type="checkbox" checked={settings.useGmail} onChange={(e) => setSettings({ useGmail: e.target.checked })} /> Gmail lezen voor voorstellen (alleen-lezen)
      </label>
      <div className="actions">
        {connected ? (
          <>
            <button className="btn" onClick={onSync}>
              Nu synchroniseren
            </button>
            <button className="btn danger" onClick={onDisconnect}>
              Ontkoppelen
            </button>
          </>
        ) : (
          <button className="btn primary" onClick={onConnect} disabled={!settings.googleClientId}>
            Verbind met Google
          </button>
        )}
      </div>
      <p className="muted small">
        Status: {statusText(sync.state)}
        {sync.lastSync ? ` · laatst ${format(new Date(sync.lastSync), 'HH:mm')}` : ''}
        {outbox.length ? ` · ${outbox.length} in wachtrij` : ''}
        {sync.message ? ` · ${sync.message}` : ''}
      </p>

      <h3>Slimme voorstellen (optioneel)</h3>
      <p className="hint">Met een Anthropic API-sleutel leest Claude je berichten en doet hij slimmere voorstellen. Zonder sleutel werkt alles lokaal.</p>
      <label>
        Anthropic API-sleutel
        <input type="password" autoComplete="off" value={settings.anthropicKey} onChange={(e) => setSettings({ anthropicKey: e.target.value.trim() })} placeholder="sk-ant-…" />
      </label>

      <h3>Tijden</h3>
      <div className="row2">
        <label>
          Werkdag van
          <input type="number" min={0} max={23} value={settings.workStartHour} onChange={(e) => setSettings({ workStartHour: clampH(e.target.value, 0, settings.workEndHour - 1) })} />
        </label>
        <label>
          tot
          <input type="number" min={1} max={24} value={settings.workEndHour} onChange={(e) => setSettings({ workEndHour: clampH(e.target.value, settings.workStartHour + 1, 24) })} />
        </label>
      </div>
      <div className="row2">
        <label>
          Agenda tonen van
          <input type="number" min={0} max={12} value={settings.dayStartHour} onChange={(e) => setSettings({ dayStartHour: clampH(e.target.value, 0, 12) })} />
        </label>
        <label>
          tot
          <input type="number" min={13} max={24} value={settings.dayEndHour} onChange={(e) => setSettings({ dayEndHour: clampH(e.target.value, 13, 24) })} />
        </label>
      </div>

      <h3>Back-up</h3>
      <div className="actions">
        <button className="btn" onClick={exportData}>
          Exporteren
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Importeren
        </button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </section>
  );
}

const clampH = (v: string, a: number, b: number) => Math.min(b, Math.max(a, parseInt(v, 10) || a));

export function statusText(s: string) {
  return (
    {
      offline: 'offline',
      idle: 'bijgewerkt',
      syncing: 'synchroniseren…',
      error: 'fout',
      'needs-auth': 'opnieuw verbinden nodig',
    } as Record<string, string>
  )[s] ?? s;
}
