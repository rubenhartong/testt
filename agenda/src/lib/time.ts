import { addDays, addMinutes, differenceInMinutes, format, formatISO, isSameDay, parseISO, startOfDay } from 'date-fns';
import type { CalEvent } from '../types';

export const uid = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const toISO = (d: Date) => formatISO(d);
export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');
export const fromDayKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

export function eventStart(e: Pick<CalEvent, 'start' | 'allDay'>): Date {
  return e.allDay ? fromDayKey(e.start.slice(0, 10)) : parseISO(e.start);
}
export function eventEnd(e: Pick<CalEvent, 'end' | 'allDay'>): Date {
  return e.allDay ? fromDayKey(e.end.slice(0, 10)) : parseISO(e.end);
}

export function isValidEvent(e: CalEvent): boolean {
  const s = eventStart(e).getTime();
  const en = eventEnd(e).getTime();
  return Number.isFinite(s) && Number.isFinite(en) && en >= s;
}

/** Events die (deels) op deze dag vallen. */
export function eventsOnDay(events: CalEvent[], day: Date): CalEvent[] {
  const ds = startOfDay(day).getTime();
  const de = addDays(startOfDay(day), 1).getTime();
  return events.filter((e) => {
    const s = eventStart(e).getTime();
    const en = eventEnd(e).getTime();
    if (e.allDay) return s < de && en > ds;
    return s < de && (en > ds || (en === s && s >= ds));
  });
}

export const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();
export const durationMin = (e: CalEvent) => Math.max(0, differenceInMinutes(eventEnd(e), eventStart(e)));

export interface Slot {
  start: Date;
  end: Date;
}

/** Bezette blokken (zonder hele-dag events), gesorteerd. */
function busyBlocks(events: CalEvent[]): Slot[] {
  return events
    .filter((e) => !e.allDay)
    .map((e) => ({ start: eventStart(e), end: eventEnd(e) }))
    .filter((b) => Number.isFinite(b.start.getTime()) && Number.isFinite(b.end.getTime()))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Zoek het eerste vrije blok van `minutes` minuten vanaf `from`, binnen werktijden.
 * Rondt af op kwartieren. Geeft null als er binnen `horizonDays` niets is.
 */
export function findFreeSlot(
  events: CalEvent[],
  from: Date,
  minutes: number,
  workStart: number,
  workEnd: number,
  horizonDays = 14,
  before?: Date,
): Slot | null {
  const busy = busyBlocks(events);
  const roundUp = (d: Date) => {
    const r = new Date(d);
    r.setSeconds(0, 0);
    const m = r.getMinutes();
    const add = (15 - (m % 15)) % 15;
    return addMinutes(r, add);
  };
  for (let i = 0; i <= horizonDays; i++) {
    const day = addDays(startOfDay(from), i);
    const dayStart = new Date(day);
    dayStart.setHours(workStart, 0, 0, 0);
    const dayEnd = new Date(day);
    dayEnd.setHours(workEnd, 0, 0, 0);
    let cursor = roundUp(new Date(Math.max(dayStart.getTime(), from.getTime())));
    const limit = before && before < dayEnd ? before : dayEnd;
    while (addMinutes(cursor, minutes) <= limit) {
      const end = addMinutes(cursor, minutes);
      const clash = busy.find((b) => b.start < end && b.end > cursor);
      if (!clash) return { start: cursor, end };
      cursor = roundUp(clash.end > cursor ? clash.end : addMinutes(cursor, 15));
    }
    if (before && before <= dayEnd) return null;
  }
  return null;
}

export const sameDay = isSameDay;

export function fmtTime(d: Date) {
  return format(d, 'HH:mm');
}
