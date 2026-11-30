import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDays, addMinutes, format, isSameDay, isSameMonth, startOfDay, startOfWeek } from 'date-fns';
import { nl } from 'date-fns/locale';
import { useStore } from './lib/store';
import { pointerDownDrag, setDropHandler, useDrag, type DragItem, type DropTarget } from './lib/drag';
import { dayKey, eventEnd, eventStart, findFreeSlot, fromDayKey, toISO, uid } from './lib/time';
import { computeSuggestions } from './lib/suggestions';
import { extractFromText, type ParseResult } from './lib/parser';
import { setSyncAnchor, startAutoSync, syncNow } from './lib/sync';
import * as G from './lib/google';
import { TimeGrid } from './components/TimeGrid';
import { QuickAdd } from './components/QuickAdd';
import { EventEditor, TaskEditor, type EventDraft } from './components/Editors';
import { InboxPanel, SettingsPanel, SuggestionsPanel, TaskPanel, statusText } from './components/Panels';
import type { CalEvent, Suggestion, Task } from './types';

type Tab = 'agenda' | 'taken' | 'voorstellen' | 'berichten' | 'instellingen';
type Editor = { type: 'event'; draft: EventDraft } | { type: 'task'; task: Partial<Task> & { title: string } } | null;

function useIsMobile() {
  const q = '(max-width: 820px)';
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener?.('change', h);
    return () => mq.removeEventListener?.('change', h);
  }, []);
  return m;
}

export default function App() {
  const s = useStore();
  const { events, tasks, messages, settings, sync } = s;
  const isMobile = useIsMobile();
  const [mode, setMode] = useState<'week' | 'day'>('week');
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [tab, setTab] = useState<Tab>(isMobile ? 'agenda' : 'voorstellen');
  const [editor, setEditor] = useState<Editor>(null);
  const [toast, setToast] = useState<{ text: string; undo?: boolean; id: number } | null>(null);
  const [connected, setConnected] = useState(G.isConnected());
  const [analyzing, setAnalyzing] = useState(false);
  const [tick, setTick] = useState(0);

  const notify = useCallback((text: string, undo = false) => setToast({ text, undo, id: Date.now() }), []);

  // Auto-verbergen toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 7000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Voorstellen elke 5 minuten herberekenen
  useEffect(() => {
    const iv = setInterval(() => setTick((x) => x + 1), 5 * 60_000);
    return () => clearInterval(iv);
  }, []);

  // Google sync
  useEffect(() => {
    G.configure(settings.googleClientId, settings.useGmail);
    if (!connected) return;
    return startAutoSync();
  }, [connected, settings.googleClientId, settings.useGmail]);
  useEffect(() => setSyncAnchor(anchor), [anchor]);

  const days = useMemo(() => {
    if (mode === 'day') return [anchor];
    const ws = startOfWeek(anchor, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  }, [mode, anchor]);

  const suggestions = useMemo(
    () =>
      computeSuggestions({
        events, tasks, messages, aiSuggestions: s.aiSuggestions, dismissed: s.dismissed,
        settings, now: new Date(),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, tasks, messages, s.aiSuggestions, s.dismissed, settings.workStartHour, settings.workEndHour, tick],
  );

  const navigate = (dir: 1 | -1) => setAnchor((a) => addDays(a, dir * (mode === 'week' ? 7 : 1)));
  const goToday = () => setAnchor(startOfDay(new Date()));
  const showDay = (d: Date) => {
    setAnchor(startOfDay(d));
    setMode('day');
    if (isMobile) setTab('agenda');
  };

  // Sneltoetsen
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || editor || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') navigate(-1);
      else if (e.key === 'ArrowRight') navigate(1);
      else if (e.key === 't') goToday();
      else if (e.key === 'w') setMode('week');
      else if (e.key === 'd') setMode('day');
      else if (e.key === 'z' && useStore.getState().undo) useStore.getState().doUndo();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  /* ----------------------------- acties ----------------------------- */

  const scheduleTaskAt = useCallback((t: Task, start: Date, end: Date) => {
    s.addEvent({ title: t.title, start: toISO(start), end: toISO(end), allDay: false, taskId: t.id });
    notify(`“${t.title}” ingepland ${format(start, "EEE d MMM 'om' HH:mm", { locale: nl })}`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const autoSchedule = (t: Task) => {
    const st = useStore.getState();
    const now = new Date();
    const before = t.due && t.due >= dayKey(now) ? addDays(fromDayKey(t.due), 1) : undefined;
    const slot =
      findFreeSlot(st.events, now, t.durationMin || 30, st.settings.workStartHour, st.settings.workEndHour, 14, before) ??
      findFreeSlot(st.events, now, t.durationMin || 30, st.settings.workStartHour, st.settings.workEndHour, 14);
    if (!slot) return notify('Geen vrij moment gevonden in de komende twee weken');
    scheduleTaskAt(t, slot.start, slot.end);
    setAnchor(startOfDay(slot.start));
  };

  // Slepen & neerzetten
  useEffect(() => {
    setDropHandler((item: DragItem, target: Exclude<DropTarget, null>) => {
      const st = useStore.getState();
      if (item.type === 'event') {
        const e = st.events.find((x) => x.id === item.id);
        if (!e) return;
        if (target.kind === 'slot') {
          const day = fromDayKey(target.day);
          const start = addMinutes(day, target.startMin);
          const end = addMinutes(day, target.endMin);
          if (!e.allDay && eventStart(e).getTime() === start.getTime() && eventEnd(e).getTime() === end.getTime()) return;
          st.updateEvent(e.id, { start: toISO(start), end: toISO(end), allDay: false }, `“${e.title}” ${item.mode === 'resize' ? 'aangepast' : 'verplaatst naar ' + format(start, "EEE HH:mm", { locale: nl })}`);
          notify(`${item.mode === 'resize' ? 'Aangepast' : 'Verplaatst'}: ${e.title} · ${format(start, 'EEE d MMM HH:mm', { locale: nl })}–${format(end, 'HH:mm')}`, true);
        } else if (target.kind === 'allday') {
          const day = fromDayKey(target.day);
          if (e.allDay) {
            const span = Math.max(1, Math.round((eventEnd(e).getTime() - eventStart(e).getTime()) / 86400000));
            st.updateEvent(e.id, { start: dayKey(day), end: dayKey(addDays(day, span)) }, `“${e.title}” verplaatst`);
          } else {
            const s0 = eventStart(e);
            const start = addMinutes(day, s0.getHours() * 60 + s0.getMinutes());
            const end = new Date(start.getTime() + (eventEnd(e).getTime() - s0.getTime()));
            st.updateEvent(e.id, { start: toISO(start), end: toISO(end) }, `“${e.title}” verplaatst`);
          }
          notify(`Verplaatst naar ${format(day, 'EEEE d MMM', { locale: nl })}`, true);
        } else if (target.kind === 'tasks' && e.taskId) {
          st.deleteEvent(e.id);
          notify('Tijdsblok verwijderd, taak staat weer open', true);
        }
      } else {
        const t = st.tasks.find((x) => x.id === item.id);
        if (!t) return;
        if (target.kind === 'slot') {
          const day = fromDayKey(target.day);
          scheduleTaskAt(t, addMinutes(day, target.startMin), addMinutes(day, target.endMin));
        } else if (target.kind === 'allday') {
          st.updateTask(t.id, { due: target.day }, `Deadline van “${t.title}” gewijzigd`);
          notify(`Deadline: ${format(fromDayKey(target.day), 'EEEE d MMM', { locale: nl })}`, true);
        }
      }
    });
  }, [notify, scheduleTaskAt]);

  const handleQuickAdd = (r: ParseResult) => {
    if (r.kind === 'task') {
      s.addTask({ title: r.title, due: r.due, done: false, durationMin: r.durationMin ?? 30, notes: r.location ? `Locatie: ${r.location}` : undefined });
      notify(`Taak toegevoegd: ${r.title}`, true);
      if (r.due) setAnchor(fromDayKey(r.due));
    } else if (r.start && r.end) {
      s.addEvent({
        title: r.title,
        start: r.allDay ? dayKey(r.start) : toISO(r.start),
        end: r.allDay ? dayKey(r.end) : toISO(r.end),
        allDay: !!r.allDay,
        location: r.location,
      });
      notify(`Toegevoegd: ${r.title} · ${format(r.start, r.allDay ? 'EEE d MMM' : 'EEE d MMM HH:mm', { locale: nl })}`, true);
      setAnchor(startOfDay(r.start));
    }
    if (isMobile && tab !== 'agenda' && tab !== 'taken') setTab(r.kind === 'task' ? 'taken' : 'agenda');
  };

  const toggleTask = (t: Task) => {
    s.updateTask(t.id, { done: !t.done }, t.done ? `“${t.title}” weer open` : `“${t.title}” afgevinkt`);
    if (!t.done) notify(`✓ ${t.title}`, true);
  };

  const accept = (sg: Suggestion) => {
    if ((sg.kind === 'task' || sg.kind === 'prep') && sg.task) {
      s.addTask(sg.task);
      notify(`Taak toegevoegd: ${sg.task.title}`, true);
    } else if (sg.event) {
      s.addEvent(sg.event);
      const st = eventStart(sg.event as CalEvent);
      notify(`Ingepland: ${sg.event.title} · ${format(st, sg.event.allDay ? 'EEE d MMM' : 'EEE d MMM HH:mm', { locale: nl })}`, true);
      setAnchor(startOfDay(st));
    }
    s.dismiss(sg.id);
  };

  const pasteMessage = async (text: string, source: 'plakken' | 'gedeeld' = 'plakken') => {
    const msg = { id: 'paste-' + uid(), source, text: text.slice(0, 5000), date: Date.now() };
    s.addMessages([msg]);
    const found = extractFromText(text, new Date());
    if (found.length) {
      notify(`${found.length} voorstel${found.length > 1 ? 'len' : ''} gevonden`);
      setTab('voorstellen');
    } else if (settings.anthropicKey) {
      notify('Ik vraag het aan Claude…');
      await runAi([msg]);
      setTab('voorstellen');
    } else {
      notify('Geen afspraak of taak herkend. Tip: vul een Anthropic-sleutel in voor slimmere herkenning.');
    }
  };

  const runAi = async (only?: typeof messages) => {
    const st = useStore.getState();
    const todo = (only ?? st.messages.filter((m) => !m.aiDone)).slice(0, 30);
    if (!todo.length) return notify('Geen nieuwe berichten om te analyseren');
    setAnalyzing(true);
    try {
      const { analyzeMessages } = await import('./lib/ai');
      const res = await analyzeMessages(st.settings.anthropicKey, todo, st.events, st.tasks);
      const ids = new Set(todo.map((m) => m.id));
      const keep = useStore.getState().aiSuggestions.filter((x) => !res.some((r) => r.id === x.id));
      st.setAiSuggestions([...keep, ...res].slice(-100));
      st._set((x) => ({ messages: x.messages.map((m) => (ids.has(m.id) ? { ...m, aiDone: true } : m)) }));
      notify(res.length ? `Claude vond ${res.length} voorstel${res.length > 1 ? 'len' : ''}` : 'Claude vond niets nieuws');
    } catch (err: any) {
      console.error(err);
      notify('Slim analyseren mislukt: ' + (err?.message ?? 'onbekende fout'));
    } finally {
      setAnalyzing(false);
    }
  };

  // Gedeelde tekst (PWA share target)
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const text = [q.get('share_title'), q.get('share_text'), q.get('share_url')].filter(Boolean).join('\n');
    if (text) {
      history.replaceState(null, '', location.pathname);
      pasteMessage(text, 'gedeeld');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    try {
      await G.requestToken(settings.googleClientId, { interactive: true, gmail: settings.useGmail });
      setConnected(true);
      notify('Verbonden met Google');
      syncNow();
    } catch (err: any) {
      notify('Verbinden mislukt: ' + (err?.message ?? err));
    }
  };
  const disconnect = () => {
    G.disconnect();
    setConnected(false);
    s.setSync({ state: 'idle', message: undefined });
    notify('Google ontkoppeld (je gegevens blijven op dit apparaat)');
  };

  const openEvent = (e: CalEvent) => setEditor({ type: 'event', draft: e });
  const openTask = (t: Task) => setEditor({ type: 'task', task: t });

  /* ------------------------------ weergave ------------------------------ */

  const title =
    mode === 'day'
      ? format(anchor, isMobile ? 'EEEE d MMM' : 'EEEE d MMMM', { locale: nl }).replace('.', '')
      : isSameMonth(days[0], days[6])
        ? format(days[0], isMobile ? 'MMMM' : 'MMMM yyyy', { locale: nl })
        : `${format(days[0], 'MMM', { locale: nl }).replace('.', '')} – ${format(days[6], isMobile ? 'MMM' : 'MMM yyyy', { locale: nl }).replace('.', '')}`;
  const isCurrent = mode === 'day' ? isSameDay(anchor, new Date()) : days.some((d) => isSameDay(d, new Date()));
  const topSuggestion = suggestions.find((x) => x.kind !== 'warning') ?? suggestions[0];
  const unscheduled = useMemo(() => {
    const now = new Date();
    const sch = new Set(events.filter((e) => e.taskId && eventEnd(e) > now).map((e) => e.taskId));
    return tasks.filter((t) => !t.done && !sch.has(t.id)).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
  }, [events, tasks]);

  const grid = (
    <div className="calendar">
      <div className="cal-toolbar">
        <div className="nav">
          <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Vorige">
            ‹
          </button>
          <button className={`btn small ${isCurrent ? '' : 'notcurrent'}`} onClick={goToday}>
            Vandaag
          </button>
          <button className="icon-btn" onClick={() => navigate(1)} aria-label="Volgende">
            ›
          </button>
        </div>
        <h1 className="cal-title">{title}</h1>
        <div className="seg">
          <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>
            Week
          </button>
          <button className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>
            Dag
          </button>
        </div>
      </div>
      {topSuggestion && (
        <div className="nudge">
          <span className="nudge-icon">💡</span>
          <div className="nudge-text">
            <strong>{topSuggestion.title}</strong>
            <span>{topSuggestion.reason}</span>
          </div>
          {topSuggestion.kind !== 'warning' && (
            <button className="btn small primary" onClick={() => accept(topSuggestion)}>
              Ja
            </button>
          )}
          <button className="btn small ghost" onClick={() => s.dismiss(topSuggestion.id)}>
            {topSuggestion.kind === 'warning' ? 'Oké' : 'Nee'}
          </button>
          {suggestions.length > 1 && (
            <button className="link small" onClick={() => setTab('voorstellen')}>
              +{suggestions.length - 1}
            </button>
          )}
        </div>
      )}
      <TimeGrid
        days={days}
        events={events}
        tasks={tasks}
        startHour={settings.dayStartHour}
        endHour={settings.dayEndHour}
        compact={isMobile}
        onHeaderTap={(d) => (mode === 'day' ? setMode('week') : showDay(d))}
        onCreateAt={(start) => setEditor({ type: 'event', draft: { title: '', start: toISO(start), end: toISO(addMinutes(start, 60)), allDay: false } })}
        onOpenEvent={openEvent}
        onOpenTask={openTask}
        onToggleTask={toggleTask}
        onSwipe={navigate}
      />
      {isMobile && unscheduled.length > 0 && (
        <div className="tray" data-droptasks>
          <span className="tray-label">Nog in te plannen · houd vast en sleep</span>
          <div className="tray-items">
            {unscheduled.slice(0, 15).map((t) => (
              <TrayChip key={t.id} t={t} onTap={() => openTask(t)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const suggestionsPanel = (
    <SuggestionsPanel
      suggestions={suggestions}
      onAccept={accept}
      onDismiss={(x) => s.dismiss(x.id)}
      onAnalyze={() => runAi()}
      analyzing={analyzing}
      canAnalyze={!!settings.anthropicKey}
    />
  );
  const tasksPanel = (
    <TaskPanel
      tasks={tasks}
      events={events}
      onOpen={openTask}
      onToggle={toggleTask}
      onAutoSchedule={autoSchedule}
      onNew={() => setEditor({ type: 'task', task: { title: '', durationMin: 30 } })}
    />
  );
  const inboxPanel = (
    <InboxPanel
      messages={messages}
      onPaste={(t) => pasteMessage(t)}
      onRemove={s.removeMessage}
      onRefresh={() => syncNow()}
      gmail={connected && settings.useGmail}
    />
  );
  const settingsPanel = <SettingsPanel connected={connected} onConnect={connect} onDisconnect={disconnect} onSync={() => syncNow()} />;

  const sidePanel =
    tab === 'taken' ? tasksPanel : tab === 'berichten' ? inboxPanel : tab === 'instellingen' ? settingsPanel : suggestionsPanel;

  const syncDot = connected ? sync.state : 'local';

  return (
    <div className={`app ${isMobile ? 'mobile' : 'desktop'}`}>
      <header className="topbar">
        <div className="brand">
          <img src="./icon.svg" alt="" width={26} height={26} />
          <span>Agenda</span>
        </div>
        <QuickAdd onSubmit={handleQuickAdd} />
        <button
          className={`sync-dot ${syncDot}`}
          title={connected ? `Google: ${statusText(sync.state)}${sync.message ? ' — ' + sync.message : ''}` : 'Niet gekoppeld aan Google'}
          onClick={() => (connected ? (sync.state === 'needs-auth' ? connect() : syncNow()) : setTab('instellingen'))}
          aria-label="Synchronisatiestatus"
        >
          <span />
          {!isMobile && (connected ? statusText(sync.state) : 'Koppel Google')}
        </button>
      </header>

      {connected && sync.state === 'needs-auth' && (
        <div className="banner">
          Je Google-sessie is verlopen. Je wijzigingen staan veilig in de wachtrij.
          <button className="btn small primary" onClick={connect}>
            Opnieuw verbinden
          </button>
        </div>
      )}

      {isMobile ? (
        <main className="mobile-main">{tab === 'agenda' ? grid : sidePanel}</main>
      ) : (
        <main className="desktop-main">
          {grid}
          <aside className="sidebar">
            <nav className="side-tabs">
              {(['voorstellen', 'taken', 'berichten', 'instellingen'] as Tab[]).map((t) => (
                <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  {t === 'voorstellen' ? 'Voorstellen' : t === 'taken' ? 'Taken' : t === 'berichten' ? 'Berichten' : '⚙︎'}
                  {t === 'voorstellen' && suggestions.length > 0 && <span className="pill">{suggestions.length}</span>}
                  {t === 'taken' && unscheduled.length > 0 && <span className="pill muted">{unscheduled.length}</span>}
                </button>
              ))}
            </nav>
            {sidePanel}
          </aside>
        </main>
      )}

      {isMobile && (
        <nav className="bottom-tabs">
          {(
            [
              ['agenda', '📅', 'Agenda'],
              ['taken', '✅', 'Taken'],
              ['voorstellen', '💡', 'Voorstellen'],
              ['berichten', '💬', 'Berichten'],
              ['instellingen', '⚙️', 'Meer'],
            ] as [Tab, string, string][]
          ).map(([t, icon, label]) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              <span className="bt-icon">
                {icon}
                {t === 'voorstellen' && suggestions.length > 0 && <span className="pill">{suggestions.length}</span>}
              </span>
              <span className="bt-label">{label}</span>
            </button>
          ))}
        </nav>
      )}

      <DragGhost />

      {toast && (
        <div className="toast" key={toast.id} role="status">
          <span>{toast.text}</span>
          {toast.undo && s.undo && (
            <button
              className="link"
              onClick={() => {
                s.doUndo();
                setToast(null);
              }}
            >
              Ongedaan maken
            </button>
          )}
        </div>
      )}

      {editor?.type === 'event' && (
        <EventEditor
          draft={editor.draft}
          linkedTask={editor.draft.taskId ? tasks.find((t) => t.id === editor.draft.taskId) : undefined}
          onClose={() => setEditor(null)}
          onToggleTask={() => {
            const t = tasks.find((x) => x.id === editor.draft.taskId);
            if (t) toggleTask(t);
          }}
          onDelete={
            editor.draft.id
              ? () => {
                  s.deleteEvent(editor.draft.id!);
                  notify('Verwijderd', true);
                  setEditor(null);
                }
              : undefined
          }
          onSave={(d) => {
            if (d.id) {
              const { id, ...rest } = d;
              s.updateEvent(id, rest, `“${d.title}” gewijzigd`);
              notify('Opgeslagen', true);
            } else {
              s.addEvent(d);
              notify(`Toegevoegd: ${d.title}`, true);
            }
            setEditor(null);
          }}
        />
      )}
      {editor?.type === 'task' && (
        <TaskEditor
          task={editor.task}
          onClose={() => setEditor(null)}
          onDelete={
            editor.task.id
              ? () => {
                  s.deleteTask(editor.task.id!);
                  notify('Taak verwijderd', true);
                  setEditor(null);
                }
              : undefined
          }
          onSchedule={
            editor.task.id
              ? () => {
                  const t = tasks.find((x) => x.id === editor.task.id);
                  setEditor(null);
                  if (t) autoSchedule(t);
                }
              : undefined
          }
          onSave={(t) => {
            if (t.id) s.updateTask(t.id, t, `Taak “${t.title}” gewijzigd`);
            else s.addTask({ title: t.title, due: t.due, durationMin: t.durationMin ?? 30, notes: t.notes, done: false });
            notify('Opgeslagen', true);
            setEditor(null);
          }}
        />
      )}
    </div>
  );
}

function TrayChip({ t, onTap }: { t: Task; onTap(): void }) {
  return (
    <div
      className="chip task tray-chip"
      onPointerDown={(e) => pointerDownDrag(e, () => ({ type: 'task', id: t.id, durationMin: t.durationMin || 30, title: t.title }), onTap)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {t.title}
    </div>
  );
}

function DragGhost() {
  const { item, target, x, y } = useDrag();
  if (!item || target?.kind === 'slot') return null;
  return (
    <div className="drag-ghost" style={{ transform: `translate(${x + 8}px, ${y + 8}px)` }}>
      {item.title}
      {target?.kind === 'allday' && <small> → deadline {format(fromDayKey(target.day), 'EEE d', { locale: nl })}</small>}
    </div>
  );
}
