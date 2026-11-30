/**
 * Centrale state. Offline-first: alles staat lokaal (localStorage) en elke wijziging
 * komt in een outbox die naar Google wordt gesynchroniseerd zodra dat kan.
 */
import { create } from 'zustand';
import type { CalEvent, Message, OutboxOp, Settings, Task } from '../types';
import { isValidEvent, uid } from './time';

const STORAGE_KEY = 'agenda-state-v1';

export interface SyncStatus {
  state: 'offline' | 'idle' | 'syncing' | 'error' | 'needs-auth';
  message?: string;
  lastSync?: number;
}

export interface AppState {
  events: CalEvent[];
  tasks: Task[];
  messages: Message[];
  outbox: OutboxOp[];
  dismissed: string[];
  /** Voorstellen die Claude uit berichten haalde (id → suggestie-data) */
  aiSuggestions: import('../types').Suggestion[];
  settings: Settings;
  sync: SyncStatus;
  undo: { label: string; events: CalEvent[]; tasks: Task[]; outbox: OutboxOp[] } | null;

  addEvent(e: Omit<CalEvent, 'id' | 'updatedAt'>): CalEvent;
  updateEvent(id: string, patch: Partial<CalEvent>, undoLabel?: string): void;
  deleteEvent(id: string): void;
  addTask(t: Omit<Task, 'id' | 'updatedAt'>): Task;
  updateTask(id: string, patch: Partial<Task>, undoLabel?: string): void;
  deleteTask(id: string): void;
  addMessages(msgs: Message[]): void;
  removeMessage(id: string): void;
  dismiss(id: string): void;
  setAiSuggestions(s: import('../types').Suggestion[]): void;
  setSettings(p: Partial<Settings>): void;
  setSync(s: Partial<SyncStatus>): void;
  doUndo(): void;
  clearUndo(): void;
  /** Voor de sync-module: vervang/merge zonder outbox-ops te maken */
  _set(fn: (s: AppState) => Partial<AppState>): void;
}

export const defaultSettings: Settings = {
  googleClientId: (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string) || '',
  anthropicKey: '',
  dayStartHour: 7,
  dayEndHour: 23,
  workStartHour: 9,
  workEndHour: 18,
  useGmail: true,
};

type Persisted = Pick<AppState, 'events' | 'tasks' | 'messages' | 'outbox' | 'dismissed' | 'settings' | 'aiSuggestions'> & { lastSync?: number };

function load(): Partial<Persisted> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Partial<Persisted>;
    // Defensief: corrupte items eruit filteren in plaats van crashen
    return {
      events: Array.isArray(data.events) ? data.events.filter((e) => e && typeof e.id === 'string' && isValidEvent(e)) : [],
      tasks: Array.isArray(data.tasks) ? data.tasks.filter((t) => t && typeof t.id === 'string' && typeof t.title === 'string') : [],
      messages: Array.isArray(data.messages) ? data.messages.slice(0, 200) : [],
      outbox: Array.isArray(data.outbox) ? data.outbox : [],
      dismissed: Array.isArray(data.dismissed) ? data.dismissed.slice(-1000) : [],
      aiSuggestions: Array.isArray(data.aiSuggestions) ? data.aiSuggestions : [],
      settings: { ...defaultSettings, ...(data.settings ?? {}) },
      lastSync: data.lastSync,
    };
  } catch (err) {
    console.error('Kon opgeslagen data niet lezen, begin schoon', err);
    try {
      localStorage.setItem(STORAGE_KEY + '-corrupt-' + Date.now(), localStorage.getItem(STORAGE_KEY) ?? '');
    } catch { /* ignore */ }
    return {};
  }
}

function queue(outbox: OutboxOp[], op: OutboxOp): OutboxOp[] {
  // Per entiteit alleen de laatste bewerking bewaren
  const rest = outbox.filter((o) => !(o.kind === op.kind && o.id === op.id));
  return [...rest, op];
}

const initial = load();

export const useStore = create<AppState>((set, get) => ({
  events: initial.events ?? [],
  tasks: initial.tasks ?? [],
  messages: initial.messages ?? [],
  outbox: initial.outbox ?? [],
  dismissed: initial.dismissed ?? [],
  aiSuggestions: initial.aiSuggestions ?? [],
  settings: initial.settings ?? defaultSettings,
  sync: { state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'idle', lastSync: initial.lastSync },
  undo: null,

  addEvent(e) {
    const ev: CalEvent = { ...e, id: uid(), updatedAt: Date.now() };
    set((s) => ({
      events: [...s.events, ev],
      outbox: queue(s.outbox, { kind: 'event', id: ev.id, action: 'upsert', attempts: 0 }),
      undo: { label: `"${ev.title}" toegevoegd`, events: s.events, tasks: s.tasks, outbox: s.outbox },
    }));
    return ev;
  },
  updateEvent(id, patch, undoLabel) {
    const s = get();
    const cur = s.events.find((e) => e.id === id);
    if (!cur || cur.readOnly) return;
    const next = { ...cur, ...patch, id, updatedAt: Date.now() };
    if (!isValidEvent(next)) return;
    set({
      events: s.events.map((e) => (e.id === id ? next : e)),
      outbox: queue(s.outbox, { kind: 'event', id, action: 'upsert', googleId: next.googleId, attempts: 0 }),
      undo: undoLabel ? { label: undoLabel, events: s.events, tasks: s.tasks, outbox: s.outbox } : s.undo,
    });
  },
  deleteEvent(id) {
    const s = get();
    const cur = s.events.find((e) => e.id === id);
    if (!cur || cur.readOnly) return;
    const outbox = cur.googleId
      ? queue(s.outbox, { kind: 'event', id, action: 'delete', googleId: cur.googleId, attempts: 0 })
      : s.outbox.filter((o) => !(o.kind === 'event' && o.id === id));
    set({
      events: s.events.filter((e) => e.id !== id),
      outbox,
      undo: { label: `"${cur.title}" verwijderd`, events: s.events, tasks: s.tasks, outbox: s.outbox },
    });
  },
  addTask(t) {
    const task: Task = { ...t, id: uid(), updatedAt: Date.now() };
    set((s) => ({
      tasks: [...s.tasks, task],
      outbox: queue(s.outbox, { kind: 'task', id: task.id, action: 'upsert', attempts: 0 }),
      undo: { label: `Taak "${task.title}" toegevoegd`, events: s.events, tasks: s.tasks, outbox: s.outbox },
    }));
    return task;
  },
  updateTask(id, patch, undoLabel) {
    const s = get();
    const cur = s.tasks.find((t) => t.id === id);
    if (!cur) return;
    const next = { ...cur, ...patch, id, updatedAt: Date.now() };
    set({
      tasks: s.tasks.map((t) => (t.id === id ? next : t)),
      outbox: queue(s.outbox, { kind: 'task', id, action: 'upsert', googleId: next.googleId, attempts: 0 }),
      undo: undoLabel ? { label: undoLabel, events: s.events, tasks: s.tasks, outbox: s.outbox } : s.undo,
    });
  },
  deleteTask(id) {
    const s = get();
    const cur = s.tasks.find((t) => t.id === id);
    if (!cur) return;
    const outbox = cur.googleId
      ? queue(s.outbox, { kind: 'task', id, action: 'delete', googleId: cur.googleId, attempts: 0 })
      : s.outbox.filter((o) => !(o.kind === 'task' && o.id === id));
    set({
      tasks: s.tasks.filter((t) => t.id !== id),
      outbox,
      undo: { label: `Taak "${cur.title}" verwijderd`, events: s.events, tasks: s.tasks, outbox: s.outbox },
    });
  },
  addMessages(msgs) {
    set((s) => {
      const known = new Set(s.messages.map((m) => m.id));
      const fresh = msgs.filter((m) => !known.has(m.id));
      if (!fresh.length) return {};
      return { messages: [...fresh, ...s.messages].sort((a, b) => b.date - a.date).slice(0, 200) };
    });
  },
  removeMessage(id) {
    set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
  },
  dismiss(id) {
    set((s) => ({ dismissed: [...s.dismissed.filter((d) => d !== id), id].slice(-1000) }));
  },
  setAiSuggestions(list) {
    set({ aiSuggestions: list });
  },
  setSettings(p) {
    set((s) => ({ settings: { ...s.settings, ...p } }));
  },
  setSync(p) {
    set((s) => ({ sync: { ...s.sync, ...p } }));
  },
  doUndo() {
    const u = get().undo;
    if (!u) return;
    // Herstel lokale state; voor entiteiten die al gesynct waren, plannen we een upsert/delete in.
    const s = get();
    let outbox = u.outbox;
    const prevEvents = new Map(u.events.map((e) => [e.id, e]));
    const prevTasks = new Map(u.tasks.map((t) => [t.id, t]));
    for (const e of s.events) if (!prevEvents.has(e.id) && e.googleId) outbox = queue(outbox, { kind: 'event', id: e.id, action: 'delete', googleId: e.googleId, attempts: 0 });
    for (const t of s.tasks) if (!prevTasks.has(t.id) && t.googleId) outbox = queue(outbox, { kind: 'task', id: t.id, action: 'delete', googleId: t.googleId, attempts: 0 });
    const curEvents = new Map(s.events.map((e) => [e.id, e]));
    const curTasks = new Map(s.tasks.map((t) => [t.id, t]));
    const events = u.events.map((e) => {
      const now = curEvents.get(e.id);
      return now?.googleId && !e.googleId ? { ...e, googleId: now.googleId } : e;
    });
    const tasks = u.tasks.map((t) => {
      const now = curTasks.get(t.id);
      return now?.googleId && !t.googleId ? { ...t, googleId: now.googleId } : t;
    });
    for (const e of events) if (curEvents.get(e.id) !== e && JSON.stringify(curEvents.get(e.id)) !== JSON.stringify(e)) outbox = queue(outbox, { kind: 'event', id: e.id, action: 'upsert', googleId: e.googleId, attempts: 0 });
    for (const t of tasks) if (JSON.stringify(curTasks.get(t.id)) !== JSON.stringify(t)) outbox = queue(outbox, { kind: 'task', id: t.id, action: 'upsert', googleId: t.googleId, attempts: 0 });
    set({ events, tasks, outbox, undo: null });
  },
  clearUndo() {
    set({ undo: null });
  },
  _set(fn) {
    set((s) => fn(s));
  },
}));

// Persistentie (gedebounced, crash-bestendig)
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist() {
  const s = useStore.getState();
  const data: Persisted = {
    events: s.events,
    tasks: s.tasks,
    messages: s.messages,
    outbox: s.outbox,
    dismissed: s.dismissed,
    aiSuggestions: s.aiSuggestions,
    settings: s.settings,
    lastSync: s.sync.lastSync,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Opslaan mislukt', err);
    // Te vol? Berichten zijn het minst belangrijk.
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, messages: [] }));
    } catch { /* geef op */ }
  }
}
if (typeof window !== 'undefined') {
  useStore.subscribe(() => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 250);
  });
  window.addEventListener('pagehide', persist);
  window.addEventListener('beforeunload', persist);
}
