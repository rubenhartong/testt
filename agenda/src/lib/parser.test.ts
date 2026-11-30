import { describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import { extractFromText, parseQuickAdd } from './parser';

// Maandag 30 november 2026, 10:00
const NOW = new Date(2026, 10, 30, 10, 0);
const f = (d?: Date) => (d ? format(d, 'yyyy-MM-dd HH:mm') : undefined);

describe('parseQuickAdd', () => {
  const cases: [string, Partial<{ kind: string; title: string; start: string; end: string; due: string; location: string; allDay: boolean }>][] = [
    ['morgen 14:00 tandarts', { kind: 'event', title: 'Tandarts', start: '2026-12-01 14:00', end: '2026-12-01 15:00' }],
    ['vrijdag 9-10:30 overleg met Piet', { kind: 'event', title: 'Overleg met Piet', start: '2026-12-04 09:00', end: '2026-12-04 10:30' }],
    ['dinsdag om 3 koffie met Anna 30 min', { kind: 'event', title: 'Koffie met Anna', start: '2026-12-01 15:00', end: '2026-12-01 15:30' }],
    ['half 3 koffie', { kind: 'event', title: 'Koffie', start: '2026-11-30 14:30' }],
    ['kwart over 4 bellen met mam', { kind: 'event', title: 'Bellen met mam', start: '2026-11-30 16:15' }],
    ['woensdag 19u30 voetbal @ Sportpark', { kind: 'event', title: 'Voetbal', start: '2026-12-02 19:30', location: 'Sportpark' }],
    ['taak boodschappen doen zaterdag', { kind: 'task', title: 'Boodschappen doen', due: '2026-12-05' }],
    ['rapport afmaken', { kind: 'task', title: 'Rapport afmaken', due: undefined }],
    ['12 december kerstborrel hele dag', { kind: 'event', title: 'Kerstborrel', allDay: true, start: '2026-12-12 00:00' }],
    ['vanavond 8 uur film', { kind: 'event', title: 'Film', start: '2026-11-30 20:00' }],
    ['volgende week dinsdag 10:00 review', { kind: 'event', title: 'Review', start: '2026-12-08 10:00' }],
    ['over 3 dagen bellen verzekering', { kind: 'task', title: 'Bellen verzekering', due: '2026-12-03' }],
    ['lunch 12:30 1,5 uur', { kind: 'event', title: 'Lunch', start: '2026-11-30 12:30', end: '2026-11-30 14:00' }],
    ['14:00-16:00 workshop', { kind: 'event', title: 'Workshop', start: '2026-11-30 14:00', end: '2026-11-30 16:00' }],
    ['9:00 standup', { kind: 'event', title: 'Standup', start: '2026-12-01 09:00' }], // 9:00 vandaag al voorbij
    ['15/1 tandarts 10:00', { kind: 'event', title: 'Tandarts', start: '2027-01-15 10:00' }],
    ['afspraak: kapper donderdag', { kind: 'event', title: 'Kapper', allDay: true, start: '2026-12-03 00:00' }],
    ['zo laat mogelijk opruimen', { kind: 'task', title: 'Zo laat mogelijk opruimen' }],
    ['ben je vrij morgen', { kind: 'task', due: '2026-12-01' }],
    ['di 10:00 tandarts', { kind: 'event', start: '2026-12-01 10:00' }],
    ['maandag 2-4 college', { kind: 'event', start: '2026-11-30 14:00', end: '2026-11-30 16:00' }],
  ];
  for (const [input, exp] of cases) {
    it(input, () => {
      const r = parseQuickAdd(input, NOW)!;
      expect(r).toBeTruthy();
      if (exp.kind) expect(r.kind).toBe(exp.kind);
      if (exp.title) expect(r.title).toBe(exp.title);
      if ('due' in exp) expect(r.due).toBe(exp.due);
      if (exp.start) expect(f(r.start)).toBe(exp.start);
      if (exp.end) expect(f(r.end)).toBe(exp.end);
      if (exp.location) expect(r.location).toBe(exp.location);
      if (exp.allDay != null) expect(!!r.allDay).toBe(exp.allDay);
    });
  }

  it('returns null for empty input', () => {
    expect(parseQuickAdd('   ', NOW)).toBeNull();
  });

  it('never throws on garbage', () => {
    const junk = ['@', '-', '99:99', '32/13', 'om', 'half', '::', '1-2-3-4', '@@@ ,,,', 'taak', '24:00 x', 'van 25 tot 30'];
    for (const j of junk) expect(() => parseQuickAdd(j, NOW)).not.toThrow();
  });
});

describe('extractFromText', () => {
  it('finds an event in a chat message', () => {
    const r = extractFromText('Hoi! Zullen we donderdag om 19:00 eten bij Luigi?', NOW);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe('event');
    expect(f(r[0].start)).toBe('2026-12-03 19:00');
    expect(r[0].title.toLowerCase()).toContain('eten bij luigi');
  });

  it('finds a deadline task', () => {
    const r = extractFromText('Kun je de offerte uiterlijk vrijdag sturen?', NOW);
    expect(r[0].kind).toBe('task');
    expect(r[0].due).toBe('2026-12-04');
  });

  it('ignores chit-chat', () => {
    expect(extractFromText('Haha leuk, tot later! Fijne dag gehad?', NOW)).toHaveLength(0);
  });
});
