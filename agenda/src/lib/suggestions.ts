/**
 * Proactieve voorstellen. Puur en deterministisch (makkelijk te testen):
 * dezelfde input geeft dezelfde voorstellen met dezelfde id's.
 */
import { addDays, addMinutes, differenceInMinutes, format, startOfDay } from 'date-fns';
import { nl } from 'date-fns/locale';
import type { CalEvent, Message, Settings, Suggestion, Task } from '../types';
import { extractFromText } from './parser';
import { dayKey, eventEnd, eventStart, eventsOnDay, findFreeSlot, fromDayKey, toISO } from './time';

export function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);

export function similar(a: string, b: string) {
  const A = new Set(norm(a));
  const B = new Set(norm(b));
  if (!A.size || !B.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.min(A.size, B.size) >= 0.6;
}

const PREP_RE = /\b(presentatie|pitch|meeting|overleg|gesprek|sollicitatie|review|demo|interview|vergadering|workshop|evaluatie|beoordeling|examen|toets|tentamen)\b/i;
const fmtDay = (d: Date) => format(d, 'EEEE d MMM', { locale: nl });
const fmtWhen = (d: Date) => format(d, "EEEE d MMM 'om' HH:mm", { locale: nl });

export interface SuggestInput {
  events: CalEvent[];
  tasks: Task[];
  messages: Message[];
  aiSuggestions: Suggestion[];
  dismissed: string[];
  settings: Pick<Settings, 'workStartHour' | 'workEndHour'>;
  now: Date;
}

export function computeSuggestions(inp: SuggestInput): Suggestion[] {
  const { events, tasks, messages, settings, now } = inp;
  const dismissed = new Set(inp.dismissed);
  const out: Suggestion[] = [];
  const today = startOfDay(now);
  const open = tasks.filter((t) => !t.done);
  // Gebruik van geplande slots binnen deze ronde zodat voorstellen niet over elkaar heen vallen
  const planned: CalEvent[] = [...events];
  const reserve = (start: Date, end: Date) =>
    planned.push({ id: 'tmp', title: '', start: toISO(start), end: toISO(end), allDay: false, updatedAt: 0 });

  const eventExists = (title: string, start?: Date) =>
    events.some((e) => similar(e.title, title) && (!start || dayKey(eventStart(e)) === dayKey(start)));
  const taskExists = (title: string) => tasks.some((t) => similar(t.title, title));
  const scheduledTaskIds = new Set(events.filter((e) => e.taskId && eventEnd(e) > now).map((e) => e.taskId));

  // A. Berichten → afspraken/taken
  const cutoff = now.getTime() - 14 * 86400000;
  for (const m of messages) {
    if (m.date < cutoff || m.aiDone) continue;
    const ref = new Date(Math.min(m.date, now.getTime()));
    const who = m.from ? `${m.source === 'gmail' ? 'Mail' : 'Bericht'} van ${m.from}` : m.source === 'gmail' ? 'Mail' : 'Bericht';
    for (const x of extractFromText(m.text, ref)) {
      if (x.kind === 'event' && x.start && x.end) {
        if (x.end < now || eventExists(x.title, x.start)) continue;
        out.push({
          id: 'msg-' + hash(m.id + x.title + x.start.toISOString()),
          kind: 'event',
          title: x.title,
          reason: `“${x.sentence.slice(0, 120)}”`,
          source: who,
          event: {
            title: x.title,
            start: x.allDay ? dayKey(x.start) : toISO(x.start),
            end: x.allDay ? dayKey(x.end) : toISO(x.end),
            allDay: !!x.allDay,
            location: x.location,
          },
          score: 0.6 + x.confidence * 0.3,
        });
      } else if (x.kind === 'task') {
        if (taskExists(x.title)) continue;
        out.push({
          id: 'msg-' + hash(m.id + x.title + (x.due ?? '')),
          kind: 'task',
          title: x.title,
          reason: `“${x.sentence.slice(0, 120)}”`,
          source: who,
          task: { title: x.title, due: x.due, done: false, durationMin: 30 },
          score: 0.5 + x.confidence * 0.3,
        });
      }
    }
  }

  // A2. Voorstellen van Claude
  for (const s of inp.aiSuggestions) {
    if (s.event) {
      if (eventEnd(s.event as CalEvent) < now || eventExists(s.event.title, eventStart(s.event as CalEvent))) continue;
    } else if (s.task && taskExists(s.task.title)) continue;
    out.push(s);
  }

  // B + C. Taken inplannen
  const toSchedule = open
    .filter((t) => t.due && !scheduledTaskIds.has(t.id))
    .map((t) => ({ t, due: fromDayKey(t.due!) }))
    .filter(({ due }) => due < addDays(today, 4))
    .sort((a, b) => a.due.getTime() - b.due.getTime())
    .slice(0, 5);
  for (const { t, due } of toSchedule) {
    const overdue = due < today;
    const before = overdue ? undefined : addDays(due, 1);
    const slot = findFreeSlot(planned, now, t.durationMin || 30, settings.workStartHour, settings.workEndHour, overdue ? 7 : 4, before);
    if (!slot) {
      out.push({
        id: 'full-' + hash(t.id + t.due),
        kind: 'warning',
        title: `Geen ruimte voor “${t.title}”`,
        reason: overdue ? 'Deze taak is over tijd en je agenda zit vol. Verplaats iets of schuif de deadline.' : `Deadline ${fmtDay(due)}, maar er is geen vrij blok meer vóór die tijd.`,
        source: 'Je taken',
        taskId: t.id,
        score: 0.85,
      });
      continue;
    }
    reserve(slot.start, slot.end);
    out.push({
      id: 'sched-' + hash(t.id + t.due),
      kind: 'schedule-task',
      title: `Plan “${t.title}” in`,
      reason: `${overdue ? 'Over tijd' : `Deadline ${fmtDay(due)}`} — vrij blok ${fmtWhen(slot.start)}`,
      source: 'Je taken',
      taskId: t.id,
      event: { title: t.title, start: toISO(slot.start), end: toISO(slot.end), allDay: false, taskId: t.id },
      score: overdue ? 0.95 : 0.8,
    });
  }

  // D. Focusblok voor een taak zonder deadline (max 1, alleen tijdens werktijd vandaag/morgen)
  const loose = open.filter((t) => !t.due && !scheduledTaskIds.has(t.id)).sort((a, b) => a.updatedAt - b.updatedAt);
  if (loose.length) {
    const t = loose[0];
    const slot = findFreeSlot(planned, now, Math.max(30, t.durationMin || 30), settings.workStartHour, settings.workEndHour, 1);
    if (slot) {
      reserve(slot.start, slot.end);
      out.push({
        id: 'focus-' + hash(t.id + dayKey(slot.start)),
        kind: 'schedule-task',
        title: `Tijd voor “${t.title}”?`,
        reason: `Je hebt ${fmtWhen(slot.start)} nog ruimte`,
        source: 'Je taken',
        taskId: t.id,
        event: { title: t.title, start: toISO(slot.start), end: toISO(slot.end), allDay: false, taskId: t.id },
        score: 0.4,
      });
    }
  }

  // E + F + G + H: kijk naar de komende dagen
  for (let i = 0; i < 7; i++) {
    const day = addDays(today, i);
    const dayEvents = eventsOnDay(events, day)
      .filter((e) => !e.allDay)
      .sort((a, b) => eventStart(a).getTime() - eventStart(b).getTime());

    // E. Lange reeks afspraken zonder pauze
    if (i < 3) {
      let chainStart: Date | null = null;
      let chainEnd: Date | null = null;
      for (const e of [...dayEvents, null]) {
        const s = e ? eventStart(e) : null;
        if (e && chainEnd && s && differenceInMinutes(s, chainEnd) <= 10) {
          if (eventEnd(e) > chainEnd) chainEnd = eventEnd(e);
          continue;
        }
        if (chainStart && chainEnd && differenceInMinutes(chainEnd, chainStart) >= 180 && chainEnd > now) {
          const bStart = chainEnd;
          const bEnd = addMinutes(bStart, 15);
          const free = !planned.some((p) => !p.allDay && eventStart(p) < bEnd && eventEnd(p) > bStart);
          out.push({
            id: 'break-' + hash(dayKey(day) + chainStart.toISOString()),
            kind: free ? 'break' : 'warning',
            title: free ? `Pauze na je afspraken (${format(bStart, 'HH:mm')})` : 'Lange zit zonder pauze',
            reason: `${fmtDay(day)}: ${Math.round(differenceInMinutes(chainEnd, chainStart) / 6) / 10} uur aaneengesloten afspraken`,
            source: 'Je agenda',
            event: free ? { title: 'Pauze', start: toISO(bStart), end: toISO(bEnd), allDay: false, color: '#10b981' } : undefined,
            score: 0.5,
          });
          if (free) reserve(bStart, bEnd);
        }
        if (e && s) {
          chainStart = s;
          chainEnd = eventEnd(e);
        }
      }
    }

    // F. Overvolle dag
    const busyMin = dayEvents.reduce((sum, e) => sum + Math.max(0, differenceInMinutes(eventEnd(e), eventStart(e))), 0);
    if (busyMin >= 6 * 60 && day >= today) {
      out.push({
        id: 'busy-' + dayKey(day) + '-' + Math.round(busyMin / 60),
        kind: 'warning',
        title: `${fmtDay(day)} is erg vol`,
        reason: `${Math.round(busyMin / 6) / 10} uur aan afspraken. Kan er iets naar een rustigere dag?`,
        source: 'Je agenda',
        score: 0.3,
      });
    }

    for (const e of dayEvents) {
      const s = eventStart(e);
      if (s < now || i > 2) continue;
      // G. Voorbereiden
      if (PREP_RE.test(e.title) && !e.taskId && !tasks.some((t) => similar(t.title, 'voorbereiden ' + e.title) || (t.title.toLowerCase().includes('voorbereid') && similar(t.title, e.title)))) {
        const dueDay = addDays(startOfDay(s), -1) >= today ? addDays(startOfDay(s), -1) : today;
        out.push({
          id: 'prep-' + hash(e.id + e.start),
          kind: 'prep',
          title: `Voorbereiden: ${e.title}`,
          reason: `${fmtWhen(s)} — even een half uur vrijmaken?`,
          source: 'Je agenda',
          task: { title: `Voorbereiden: ${e.title}`, due: dayKey(dueDay), done: false, durationMin: 30 },
          score: 0.55,
        });
      }
      // H. Reistijd
      if (e.location && e.location.trim().length > 2 && !/(online|teams|zoom|meet|thuis|bellen|call)/i.test(e.location)) {
        const tEnd = s;
        const tStart = addMinutes(s, -30);
        const free = !planned.some((p) => p.id !== e.id && !p.allDay && eventStart(p) < tEnd && eventEnd(p) > tStart);
        const already = events.some((p) => /^reistijd/i.test(p.title) && eventEnd(p).getTime() === s.getTime());
        if (free && !already && tStart > now) {
          reserve(tStart, tEnd);
          out.push({
            id: 'travel-' + hash(e.id + e.start),
            kind: 'travel',
            title: `Reistijd naar ${e.location}`,
            reason: `Voor “${e.title}” om ${format(s, 'HH:mm')} — 30 min blokkeren`,
            source: 'Je agenda',
            event: { title: `Reistijd: ${e.title}`, start: toISO(tStart), end: toISO(tEnd), allDay: false, color: '#94a3b8' },
            score: 0.45,
          });
        }
      }
    }
  }

  const seen = new Set<string>();
  return out
    .filter((s) => !dismissed.has(s.id) && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, 15);
}
