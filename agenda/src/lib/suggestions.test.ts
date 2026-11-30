import { describe, expect, it } from 'vitest';
import { computeSuggestions } from './suggestions';
import { findFreeSlot, toISO } from './time';
import type { CalEvent, Task } from '../types';

const NOW = new Date(2026, 10, 30, 10, 0); // ma 30 nov 10:00
const ev = (title: string, d: number, h1: number, h2: number, extra: Partial<CalEvent> = {}): CalEvent => ({
  id: title, title, start: toISO(new Date(2026, 10, d, h1)), end: toISO(new Date(2026, 10, d, h2)), allDay: false, updatedAt: 0, ...extra,
});
const task = (title: string, due?: string, extra: Partial<Task> = {}): Task => ({ id: title, title, due, done: false, durationMin: 60, updatedAt: 0, ...extra });
const base = { messages: [], aiSuggestions: [], dismissed: [], settings: { workStartHour: 9, workEndHour: 18 }, now: NOW };

describe('findFreeSlot', () => {
  it('skips busy blocks', () => {
    const s = findFreeSlot([ev('a', 30, 10, 12)], NOW, 60, 9, 18)!;
    expect(s.start.getHours()).toBe(12);
  });
  it('moves to next day when full', () => {
    const s = findFreeSlot([ev('a', 30, 9, 18)], NOW, 60, 9, 18)!;
    expect(s.start.getDate()).toBe(1);
    expect(s.start.getHours()).toBe(9);
  });
  it('respects before', () => {
    expect(findFreeSlot([ev('a', 30, 9, 18)], NOW, 60, 9, 18, 5, new Date(2026, 10, 30, 23))).toBeNull();
  });
});

describe('computeSuggestions', () => {
  it('schedules overdue task into free slot without overlapping', () => {
    const r = computeSuggestions({ ...base, events: [ev('Meeting', 30, 10, 11)], tasks: [task('Belasting', '2026-11-28'), task('Offerte', '2026-12-01')] });
    const sched = r.filter((s) => s.kind === 'schedule-task');
    expect(sched.length).toBeGreaterThanOrEqual(2);
    const [a, b] = sched;
    expect(a.title).toContain('Belasting');
    expect(a.event!.start).not.toBe(b.event!.start);
  });

  it('suggests prep and travel time', () => {
    const r = computeSuggestions({ ...base, events: [ev('Presentatie klant', 31, 14, 15, { location: 'Utrecht' })], tasks: [] });
    expect(r.some((s) => s.kind === 'prep')).toBe(true);
    expect(r.some((s) => s.kind === 'travel')).toBe(true);
  });

  it('suggests a break after a long chain', () => {
    const r = computeSuggestions({ ...base, events: [ev('A', 30, 11, 12), ev('B', 30, 12, 13), ev('C', 30, 13, 14, {})], tasks: [] });
    expect(r.some((s) => s.kind === 'break')).toBe(true);
  });

  it('extracts from messages and dedupes against agenda', () => {
    const msg = { id: 'm1', source: 'plakken' as const, text: 'Zullen we donderdag om 19:00 eten bij Luigi?', date: NOW.getTime() };
    const r1 = computeSuggestions({ ...base, events: [], tasks: [], messages: [msg] });
    expect(r1.some((s) => s.kind === 'event')).toBe(true);
    const r2 = computeSuggestions({ ...base, events: [ev('Eten bij Luigi', 33, 19, 21)], tasks: [], messages: [msg] });
    expect(r2.some((s) => s.kind === 'event')).toBe(false);
  });

  it('hides dismissed and is deterministic', () => {
    const inp = { ...base, events: [], tasks: [task('X', '2026-11-29')] };
    const r1 = computeSuggestions(inp);
    const r2 = computeSuggestions(inp);
    expect(r1.map((s) => s.id)).toEqual(r2.map((s) => s.id));
    const r3 = computeSuggestions({ ...inp, dismissed: r1.map((s) => s.id) });
    expect(r3).toHaveLength(0);
  });
});
