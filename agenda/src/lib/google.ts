/**
 * Google-koppeling via Google Identity Services (OAuth 2 token-client, volledig in de browser).
 * Scopes: Agenda (events), Taken en Gmail (alleen-lezen, voor voorstellen).
 */
import type { CalEvent, Message, Task } from '../types';
import { eventEnd, eventStart } from './time';
import { addDays } from 'date-fns';

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
];
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const TOKEN_KEY = 'agenda-google-token';

interface TokenInfo {
  token: string;
  expires: number;
  scope: string;
}

declare global {
  interface Window {
    google?: any;
  }
}

export class AuthError extends Error {}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('Kon Google-login niet laden (offline?)'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

function readToken(): TokenInfo | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null') as TokenInfo | null;
    if (t && t.expires > Date.now() + 60_000) return t;
  } catch { /* ignore */ }
  return null;
}

export function isConnected() {
  return !!localStorage.getItem(TOKEN_KEY);
}
export function hasGmailScope() {
  const t = readToken();
  return !!t && t.scope.includes('gmail');
}

export function disconnect() {
  const t = readToken();
  localStorage.removeItem(TOKEN_KEY);
  try {
    if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.token, () => {});
  } catch { /* ignore */ }
}

/**
 * Vraag een (nieuw) token. `interactive` = mag een popup tonen (moet vanuit een klik).
 * Zonder interactive proberen we stil te vernieuwen; lukt dat niet → AuthError.
 */
export async function requestToken(clientId: string, opts: { interactive: boolean; gmail: boolean }): Promise<string> {
  if (!clientId) throw new AuthError('Nog geen Google Client ID ingesteld');
  await loadGis();
  const scope = [...SCOPES, ...(opts.gmail ? [GMAIL_SCOPE] : [])].join(' ');
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        reject(new AuthError('Google reageerde niet op tijd'));
      }
    }, opts.interactive ? 120_000 : 15_000);
    try {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope,
        prompt: opts.interactive ? '' : 'none',
        callback: (resp: any) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (resp.error || !resp.access_token) {
            reject(new AuthError(resp.error_description || resp.error || 'Inloggen mislukt'));
            return;
          }
          const info: TokenInfo = {
            token: resp.access_token,
            expires: Date.now() + (Number(resp.expires_in) || 3600) * 1000,
            scope: resp.scope || scope,
          };
          localStorage.setItem(TOKEN_KEY, JSON.stringify(info));
          resolve(info.token);
        },
        error_callback: (err: any) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(new AuthError(err?.message || err?.type || 'Inloggen geannuleerd'));
        },
      });
      client.requestAccessToken();
    } catch (err) {
      done = true;
      clearTimeout(timer);
      reject(err);
    }
  });
}

let currentClientId = '';
let currentGmail = false;
export function configure(clientId: string, gmail: boolean) {
  currentClientId = clientId;
  currentGmail = gmail;
}

async function getToken(): Promise<string> {
  const t = readToken();
  if (t) return t.token;
  if (!isConnected()) throw new AuthError('Niet verbonden met Google');
  return requestToken(currentClientId, { interactive: false, gmail: currentGmail });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch met token, retries bij 429/5xx/netwerkfouten en één token-vernieuwing bij 401. */
async function api<T>(url: string, init: RequestInit = {}, attempt = 0): Promise<T> {
  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
  } catch (err) {
    if (attempt < 3) {
      await sleep(500 * 2 ** attempt);
      return api<T>(url, init, attempt + 1);
    }
    throw err;
  }
  if (res.status === 401 && attempt === 0) {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: '', expires: 0, scope: '' }));
    return api<T>(url, init, attempt + 1);
  }
  if (res.status === 401) throw new AuthError('Sessie verlopen');
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await sleep(800 * 2 ** attempt + Math.random() * 300);
    return api<T>(url, init, attempt + 1);
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = await res.json();
      msg = j?.error?.message || msg;
    } catch { /* ignore */ }
    const e = new Error(msg) as Error & { status?: number };
    e.status = res.status;
    throw e;
  }
  return res.json() as Promise<T>;
}

/* --------------------------- Agenda --------------------------- */

const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

function fromGoogleEvent(g: any): Omit<CalEvent, 'id'> | null {
  if (!g || g.status === 'cancelled') return null;
  const allDay = !!g.start?.date;
  const start = allDay ? g.start.date : g.start?.dateTime;
  const end = allDay ? g.end?.date : g.end?.dateTime;
  if (!start || !end) return null;
  // Uitnodigingen van anderen kun je in Google niet verplaatsen → alleen-lezen
  const readOnly = !!(g.organizer && !g.organizer.self && !g.guestsCanModify) || g.locked === true;
  return {
    title: g.summary || '(geen titel)',
    start,
    end,
    allDay,
    location: g.location,
    notes: g.description,
    googleId: g.id,
    recurring: !!g.recurringEventId,
    readOnly,
    taskId: g.extendedProperties?.private?.agendaTaskId,
    updatedAt: g.updated ? Date.parse(g.updated) : Date.now(),
  };
}

function toGoogleEvent(e: CalEvent) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    summary: e.title,
    location: e.location || '',
    description: e.notes || '',
    start: e.allDay ? { date: e.start.slice(0, 10) } : { dateTime: eventStart(e).toISOString(), timeZone: tz },
    end: e.allDay ? { date: e.end.slice(0, 10) } : { dateTime: eventEnd(e).toISOString(), timeZone: tz },
    extendedProperties: e.taskId ? { private: { agendaTaskId: e.taskId } } : undefined,
  };
}

export async function listEvents(from: Date, to: Date): Promise<Omit<CalEvent, 'id'>[]> {
  const out: Omit<CalEvent, 'id'>[] = [];
  let pageToken = '';
  for (let i = 0; i < 20; i++) {
    const params = new URLSearchParams({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '2500',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const r = await api<any>(`${CAL}?${params}`);
    for (const g of r.items || []) {
      const e = fromGoogleEvent(g);
      if (e) out.push(e);
    }
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

export async function upsertEvent(e: CalEvent): Promise<string> {
  const body = JSON.stringify(toGoogleEvent(e));
  if (e.googleId) {
    try {
      const r = await api<any>(`${CAL}/${encodeURIComponent(e.googleId)}`, { method: 'PATCH', body });
      return r.id;
    } catch (err: any) {
      // Event is in Google verwijderd → opnieuw aanmaken
      if (err?.status !== 404 && err?.status !== 410) throw err;
    }
  }
  const r = await api<any>(CAL, { method: 'POST', body });
  return r.id;
}

export async function deleteEvent(googleId: string): Promise<void> {
  try {
    await api(`${CAL}/${encodeURIComponent(googleId)}`, { method: 'DELETE' });
  } catch (err: any) {
    if (err?.status !== 404 && err?.status !== 410) throw err;
  }
}

/* --------------------------- Taken --------------------------- */

const TASKS = 'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks';

function fromGoogleTask(g: any): Omit<Task, 'id'> | null {
  if (!g || g.deleted || !g.title) return null;
  const meta = /\[duur:(\d+)\]/.exec(g.notes || '');
  return {
    title: g.title,
    notes: (g.notes || '').replace(/\s*\[duur:\d+\]/, '') || undefined,
    due: g.due ? g.due.slice(0, 10) : undefined,
    done: g.status === 'completed',
    durationMin: meta ? +meta[1] : 30,
    googleId: g.id,
    updatedAt: g.updated ? Date.parse(g.updated) : Date.now(),
  };
}

function toGoogleTask(t: Task) {
  return {
    title: t.title,
    notes: `${t.notes ?? ''}${t.durationMin && t.durationMin !== 30 ? ` [duur:${t.durationMin}]` : ''}`.trim(),
    due: t.due ? `${t.due}T00:00:00.000Z` : null,
    status: t.done ? 'completed' : 'needsAction',
    ...(t.done ? {} : { completed: null }),
  };
}

export async function listTasks(): Promise<Omit<Task, 'id'>[]> {
  const out: Omit<Task, 'id'>[] = [];
  let pageToken = '';
  const since = addDays(new Date(), -30).toISOString();
  for (let i = 0; i < 20; i++) {
    const params = new URLSearchParams({ maxResults: '100', showCompleted: 'true', showHidden: 'true', completedMin: since });
    // completedMin filtert alleen afgeronde taken; open taken komen altijd mee
    if (pageToken) params.set('pageToken', pageToken);
    const r = await api<any>(`${TASKS}?${params}`);
    for (const g of r.items || []) {
      const t = fromGoogleTask(g);
      if (t) out.push(t);
    }
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

export async function upsertTask(t: Task): Promise<string> {
  const body = JSON.stringify(toGoogleTask(t));
  if (t.googleId) {
    try {
      const r = await api<any>(`${TASKS}/${encodeURIComponent(t.googleId)}`, { method: 'PATCH', body });
      return r.id;
    } catch (err: any) {
      if (err?.status !== 404 && err?.status !== 410) throw err;
    }
  }
  const r = await api<any>(TASKS, { method: 'POST', body });
  return r.id;
}

export async function deleteTask(googleId: string): Promise<void> {
  try {
    await api(`${TASKS}/${encodeURIComponent(googleId)}`, { method: 'DELETE' });
  } catch (err: any) {
    if (err?.status !== 404 && err?.status !== 410) throw err;
  }
}

/* --------------------------- Gmail --------------------------- */

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';

function decodeEntities(s: string) {
  const el = document.createElement('textarea');
  el.innerHTML = s;
  return el.value;
}

export async function listRecentMessages(): Promise<Message[]> {
  const q = 'newer_than:7d -category:promotions -category:social -category:updates -in:sent';
  const r = await api<any>(`${GMAIL}?${new URLSearchParams({ q, maxResults: '25' })}`);
  const ids: string[] = (r.messages || []).map((m: any) => m.id);
  const out: Message[] = [];
  // Rustig aan: max 5 tegelijk
  for (let i = 0; i < ids.length; i += 5) {
    const batch = await Promise.allSettled(
      ids.slice(i, i + 5).map((id) =>
        api<any>(`${GMAIL}/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`),
      ),
    );
    for (const b of batch) {
      if (b.status !== 'fulfilled') continue;
      const m = b.value;
      const h = (name: string) => m.payload?.headers?.find((x: any) => x.name === name)?.value as string | undefined;
      const from = (h('From') || '').replace(/<.*>/, '').replace(/"/g, '').trim();
      const subject = h('Subject') || '';
      out.push({
        id: 'gmail-' + m.id,
        source: 'gmail',
        from,
        subject,
        text: `${subject}. ${decodeEntities(m.snippet || '')}`,
        date: Number(m.internalDate) || Date.now(),
      });
    }
  }
  return out;
}

export const rangeAround = (d: Date) => ({ from: addDays(d, -45), to: addDays(d, 120) });
