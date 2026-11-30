/**
 * Tweerichtings-synchronisatie met Google.
 * 1. Outbox wegschrijven (lokale wijzigingen gaan altijd voor)
 * 2. Agenda + taken ophalen en samenvoegen
 * 3. (optioneel) recente mails ophalen voor voorstellen
 * Eén sync tegelijk; fouten laten de app nooit crashen.
 */
import { useStore } from './store';
import * as G from './google';
import { eventStart, uid } from './time';
import type { CalEvent, Task } from '../types';

let running: Promise<void> | null = null;
let again = false;
let anchor = new Date();

export function setSyncAnchor(d: Date) {
  const diff = Math.abs(d.getTime() - anchor.getTime());
  anchor = d;
  // Ver buiten het opgehaalde bereik genavigeerd → opnieuw ophalen
  if (diff > 30 * 86400000) syncNow();
}

export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncOnce() {
  const st = useStore.getState();
  if (!G.isConnected() || !st.settings.googleClientId) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    st.setSync({ state: 'offline', message: 'Offline — wijzigingen worden later gesynchroniseerd' });
    return;
  }
  G.configure(st.settings.googleClientId, st.settings.useGmail);
  st.setSync({ state: 'syncing', message: undefined });
  try {
    await pushOutbox();
    await pullEvents();
    await pullTasks();
    if (st.settings.useGmail && G.hasGmailScope()) {
      try {
        const msgs = await G.listRecentMessages();
        useStore.getState().addMessages(msgs);
      } catch (err) {
        console.warn('Gmail ophalen mislukt', err);
      }
    }
    const pending = useStore.getState().outbox.length;
    useStore.getState().setSync({
      state: 'idle',
      lastSync: Date.now(),
      message: pending ? `${pending} wijziging(en) wachten nog` : undefined,
    });
  } catch (err: any) {
    console.error('Sync mislukt', err);
    if (err instanceof G.AuthError) {
      useStore.getState().setSync({ state: 'needs-auth', message: 'Opnieuw verbinden met Google nodig' });
    } else {
      useStore.getState().setSync({ state: 'error', message: err?.message || 'Synchronisatie mislukt' });
    }
  }
}

async function pushOutbox() {
  // Werk op een snapshot; nieuwe ops die tijdens het pushen binnenkomen blijven staan.
  const ops = [...useStore.getState().outbox];
  for (const op of ops) {
    const s = useStore.getState();
    try {
      if (op.kind === 'event') {
        const ev = s.events.find((e) => e.id === op.id);
        if (op.action === 'delete') {
          if (op.googleId) await G.deleteEvent(op.googleId);
        } else if (ev && !ev.readOnly) {
          const stamp = ev.updatedAt;
          const gid = await G.upsertEvent(ev);
          setGoogleId('event', ev.id, gid);
          // Is het item tijdens het uploaden opnieuw gewijzigd? Dan laten we de op staan.
          if (useStore.getState().events.find((e) => e.id === ev.id)?.updatedAt !== stamp) continue;
        }
      } else {
        const t = s.tasks.find((x) => x.id === op.id);
        if (op.action === 'delete') {
          if (op.googleId) await G.deleteTask(op.googleId);
        } else if (t) {
          const stamp = t.updatedAt;
          const gid = await G.upsertTask(t);
          setGoogleId('task', t.id, gid);
          if (useStore.getState().tasks.find((x) => x.id === t.id)?.updatedAt !== stamp) continue;
        }
      }
      removeOp(op.kind, op.id, op.action);
    } catch (err: any) {
      if (err instanceof G.AuthError) throw err;
      const status = err?.status as number | undefined;
      const permanent = status != null && status >= 400 && status < 500 && status !== 408 && status !== 429;
      bumpOp(op.kind, op.id, String(err?.message ?? err), permanent);
      if (!permanent) throw err; // netwerk/server: later opnieuw, volgorde bewaren
    }
  }
}

function setGoogleId(kind: 'event' | 'task', id: string, googleId: string) {
  useStore.getState()._set((s) =>
    kind === 'event'
      ? { events: s.events.map((e) => (e.id === id ? { ...e, googleId } : e)) }
      : { tasks: s.tasks.map((t) => (t.id === id ? { ...t, googleId } : t)) },
  );
}

function removeOp(kind: string, id: string, action: string) {
  useStore.getState()._set((s) => ({ outbox: s.outbox.filter((o) => !(o.kind === kind && o.id === id && o.action === action)) }));
}

function bumpOp(kind: string, id: string, msg: string, permanent: boolean) {
  useStore.getState()._set((s) => ({
    outbox: s.outbox
      .map((o) => (o.kind === kind && o.id === id ? { ...o, attempts: o.attempts + 1, lastError: msg } : o))
      // Permanente fout (bv. geen rechten): na 3 pogingen opgeven, Google-versie wint bij volgende pull
      .filter((o) => !(permanent && o.kind === kind && o.id === id && o.attempts >= 3)),
  }));
}

async function pullEvents() {
  const { from, to } = G.rangeAround(anchor);
  const remote = await G.listEvents(from, to);
  useStore.getState()._set((s) => {
    const pending = new Set(s.outbox.filter((o) => o.kind === 'event').map((o) => o.id));
    const byGoogle = new Map<string, CalEvent>();
    for (const e of s.events) if (e.googleId) byGoogle.set(e.googleId, e);
    const seen = new Set<string>();
    const next: CalEvent[] = [];
    for (const r of remote) {
      if (!r.googleId || seen.has(r.googleId)) continue;
      seen.add(r.googleId);
      const local = byGoogle.get(r.googleId);
      if (local && pending.has(local.id)) next.push(local);
      else if (local) next.push({ ...local, ...r, taskId: r.taskId ?? local.taskId, id: local.id });
      else next.push({ ...r, id: uid() } as CalEvent);
    }
    for (const e of s.events) {
      if (e.googleId && seen.has(e.googleId)) continue;
      if (!e.googleId || pending.has(e.id)) {
        next.push(e); // nog niet geüpload
        continue;
      }
      // Buiten het opgehaalde bereik → bewaren; binnen bereik en niet meer in Google → verwijderd
      const t = eventStart(e).getTime();
      if (t < from.getTime() || t > to.getTime()) next.push(e);
    }
    return { events: next };
  });
}

async function pullTasks() {
  const remote = await G.listTasks();
  useStore.getState()._set((s) => {
    const pending = new Set(s.outbox.filter((o) => o.kind === 'task').map((o) => o.id));
    const byGoogle = new Map<string, Task>();
    for (const t of s.tasks) if (t.googleId) byGoogle.set(t.googleId, t);
    const seen = new Set<string>();
    const next: Task[] = [];
    for (const r of remote) {
      if (!r.googleId || seen.has(r.googleId)) continue;
      seen.add(r.googleId);
      const local = byGoogle.get(r.googleId);
      if (local && pending.has(local.id)) next.push(local);
      else if (local) next.push({ ...local, ...r, id: local.id });
      else next.push({ ...r, id: uid() } as Task);
    }
    for (const t of s.tasks) {
      if (t.googleId && seen.has(t.googleId)) continue;
      if (!t.googleId || pending.has(t.id)) next.push(t);
      // Afgeronde taken ouder dan 30 dagen vallen buiten de lijst → lokaal ook weg; open taken die weg zijn → verwijderd
    }
    return { tasks: next };
  });
}

/** Automatisch synchroniseren: bij start, elke 2 minuten, bij focus/online en kort na wijzigingen. */
export function startAutoSync() {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let prevOutbox = useStore.getState().outbox;
  const unsub = useStore.subscribe((s) => {
    if (s.outbox === prevOutbox) return;
    prevOutbox = s.outbox;
    if (!s.outbox.some((o) => o.attempts === 0)) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => syncNow(), 1500);
  });
  const onFocus = () => syncNow();
  const onOnline = () => syncNow();
  const onOffline = () => useStore.getState().setSync({ state: 'offline', message: 'Offline — wijzigingen worden later gesynchroniseerd' });
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  const iv = setInterval(() => syncNow(), 120_000);
  syncNow();
  return () => {
    unsub();
    clearTimeout(debounce);
    clearInterval(iv);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}
