import { beforeEach, describe, expect, it, vi } from 'vitest';

// Nagebootste Google: een in-memory agenda en takenlijst
const remote = vi.hoisted(() => ({
  events: new Map<string, any>(),
  tasks: new Map<string, any>(),
  n: 0,
  failNext: 0,
}));

vi.mock('./google', () => {
  class AuthError extends Error {}
  const maybeFail = () => {
    if (remote.failNext > 0) {
      remote.failNext--;
      const e: any = new Error('server error');
      e.status = 503;
      throw e;
    }
  };
  return {
    AuthError,
    isConnected: () => true,
    hasGmailScope: () => false,
    configure: () => {},
    rangeAround: (d: Date) => ({ from: new Date(d.getTime() - 45 * 864e5), to: new Date(d.getTime() + 120 * 864e5) }),
    listEvents: async () => [...remote.events.values()].map((e) => ({ ...e })),
    listTasks: async () => [...remote.tasks.values()].map((t) => ({ ...t })),
    listRecentMessages: async () => [],
    upsertEvent: async (e: any) => {
      maybeFail();
      const id = e.googleId ?? 'g' + ++remote.n;
      remote.events.set(id, { title: e.title, start: e.start, end: e.end, allDay: e.allDay, googleId: id, updatedAt: Date.now() });
      return id;
    },
    deleteEvent: async (id: string) => {
      maybeFail();
      remote.events.delete(id);
    },
    upsertTask: async (t: any) => {
      maybeFail();
      const id = t.googleId ?? 'gt' + ++remote.n;
      remote.tasks.set(id, { title: t.title, due: t.due, done: t.done, durationMin: t.durationMin, googleId: id, updatedAt: Date.now() });
      return id;
    },
    deleteTask: async (id: string) => {
      remote.tasks.delete(id);
    },
  };
});

const { useStore } = await import('./store');
const { syncNow } = await import('./sync');

const iso = (h: number, d = 0) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 11) + String(h).padStart(2, '0') + ':00:00.000Z';

beforeEach(() => {
  remote.events.clear();
  remote.tasks.clear();
  remote.failNext = 0;
  useStore.setState({ events: [], tasks: [], outbox: [], settings: { ...useStore.getState().settings, googleClientId: 'x', useGmail: false } });
});

describe('sync', () => {
  it('uploads local items and stores google ids', async () => {
    const e = useStore.getState().addEvent({ title: 'A', start: iso(10), end: iso(11), allDay: false });
    useStore.getState().addTask({ title: 'T', done: false, durationMin: 30 });
    await syncNow();
    const s = useStore.getState();
    expect(s.outbox).toHaveLength(0);
    expect(s.events.find((x) => x.id === e.id)?.googleId).toBeTruthy();
    expect(remote.events.size).toBe(1);
    expect(remote.tasks.size).toBe(1);
    expect(s.sync.state).toBe('idle');
  });

  it('pulls remote changes and deletions', async () => {
    useStore.getState().addEvent({ title: 'A', start: iso(10), end: iso(11), allDay: false });
    await syncNow();
    const gid = [...remote.events.keys()][0];
    remote.events.get(gid).title = 'A (gewijzigd in Google)';
    remote.events.set('gX', { title: 'Nieuw uit Google', start: iso(14), end: iso(15), allDay: false, googleId: 'gX', updatedAt: 1 });
    await syncNow();
    let titles = useStore.getState().events.map((e) => e.title).sort();
    expect(titles).toEqual(['A (gewijzigd in Google)', 'Nieuw uit Google']);
    remote.events.delete('gX');
    await syncNow();
    titles = useStore.getState().events.map((e) => e.title);
    expect(titles).toEqual(['A (gewijzigd in Google)']);
  });

  it('local pending edits win over remote during pull', async () => {
    const e = useStore.getState().addEvent({ title: 'A', start: iso(10), end: iso(11), allDay: false });
    await syncNow();
    remote.failNext = 10; // Google even onbereikbaar
    useStore.getState().updateEvent(e.id, { title: 'Lokaal' });
    await syncNow();
    expect(useStore.getState().sync.state).toBe('error');
    expect(useStore.getState().events[0].title).toBe('Lokaal');
    expect(useStore.getState().outbox).toHaveLength(1);
    remote.failNext = 0;
    await syncNow();
    expect(useStore.getState().outbox).toHaveLength(0);
    expect([...remote.events.values()][0].title).toBe('Lokaal');
  });

  it('deletes propagate and undo restores', async () => {
    const e = useStore.getState().addEvent({ title: 'Weg', start: iso(10), end: iso(11), allDay: false });
    await syncNow();
    useStore.getState().deleteEvent(e.id);
    await syncNow();
    expect(remote.events.size).toBe(0);
    useStore.getState().doUndo();
    await syncNow();
    expect(useStore.getState().events.map((x) => x.title)).toEqual(['Weg']);
    expect(remote.events.size).toBe(1);
  });

  it('concurrent sync calls do not duplicate uploads', async () => {
    useStore.getState().addEvent({ title: 'Eén', start: iso(10), end: iso(11), allDay: false });
    await Promise.all([syncNow(), syncNow(), syncNow()]);
    expect(remote.events.size).toBe(1);
    expect(useStore.getState().events).toHaveLength(1);
  });
});
