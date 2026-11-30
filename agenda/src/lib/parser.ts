/**
 * Natuurlijke-taal parser (Nederlands, met wat Engels) voor snelle invoer.
 * Werkt volledig lokaal en deterministisch: "morgen 14:00 tandarts", "vrijdag 9-10:30 overleg @ kantoor",
 * "taak boodschappen doen zaterdag", "half 3 koffie met Anna 30 min".
 */
import { addDays, addMinutes, startOfDay } from 'date-fns';
import { dayKey } from './time';

export interface ParseResult {
  kind: 'event' | 'task';
  title: string;
  start?: Date;
  end?: Date;
  allDay?: boolean;
  /** YYYY-MM-DD */
  due?: string;
  location?: string;
  durationMin?: number;
  /** Was er een datum of tijd gevonden? */
  hasWhen: boolean;
}

const WEEKDAYS: Record<string, number> = {
  zondag: 0, zo: 0, sunday: 0, sun: 0,
  maandag: 1, ma: 1, monday: 1, mon: 1,
  dinsdag: 2, di: 2, tuesday: 2, tue: 2,
  woensdag: 3, wo: 3, woe: 3, wednesday: 3, wed: 3,
  donderdag: 4, do: 4, don: 4, thursday: 4, thu: 4,
  vrijdag: 5, vr: 5, vrij: 5, friday: 5, fri: 5,
  zaterdag: 6, za: 6, zat: 6, saturday: 6, sat: 6,
};

const MONTHS: [RegExp, number][] = [
  [/^jan(uari|uary)?$/, 0], [/^feb(ruari|ruary)?$/, 1], [/^(maart|mrt|mar|march)$/, 2], [/^apr(il)?$/, 3],
  [/^(mei|may)$/, 4], [/^jun(i|e)?$/, 5], [/^jul(i|y)?$/, 6], [/^aug(ustus|ust)?$/, 7],
  [/^sep(t|tember)?$/, 8], [/^(okt|oct)(ober|ober)?$/, 9], [/^nov(ember)?$/, 10], [/^dec(ember)?$/, 11],
];
const MONTH_RE = 'jan(?:uari|uary)?|feb(?:ruari|ruary)?|maart|mrt|mar(?:ch)?|apr(?:il)?|mei|may|jun(?:i|e)?|jul(?:i|y)?|aug(?:ustus|ust)?|sept?(?:ember)?|o[kc]t(?:ober)?|nov(?:ember)?|dec(?:ember)?';

const NUMWORDS: Record<string, number> = {
  een: 1, één: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12,
};
const NUM_RE = '(\\d{1,2}|een|één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf)';
const num = (s: string) => (NUMWORDS[s] ?? parseInt(s, 10));

const WD_FULL = Object.keys(WEEKDAYS).filter((k) => k.length > 4).sort((a, b) => b.length - a.length).join('|');
const WD_SHORT = Object.keys(WEEKDAYS).filter((k) => k.length <= 4).sort((a, b) => b.length - a.length).join('|');
/** Volledige dagnamen altijd; afkortingen ("di", "zo") alleen als er een tijd/datum op volgt, anders botst het met gewone woorden. */
const WD_RE = `${WD_FULL}|(?:${WD_SHORT})(?=\\.?\\s+(?:\\d|om\\b|half\\b|kwart\\b))`;

class Cursor {
  text: string;
  lower: string;
  constructor(input: string) {
    this.text = input;
    this.lower = input.toLowerCase();
  }
  /** Zoek regex in lowercase tekst, haal de match weg uit beide strings. */
  take(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.lower);
    if (!m) return null;
    const blank = ' '.repeat(m[0].length);
    this.text = this.text.slice(0, m.index) + blank + this.text.slice(m.index + m[0].length);
    this.lower = this.lower.slice(0, m.index) + blank + this.lower.slice(m.index + m[0].length);
    return m;
  }
  test(re: RegExp) {
    return re.test(this.lower);
  }
}

function nextWeekday(now: Date, wd: number, forceNextWeek: boolean): Date {
  const today = startOfDay(now);
  let diff = (wd - today.getDay() + 7) % 7;
  if (forceNextWeek) {
    // "volgende week dinsdag": dag in de week na deze (weken beginnen op maandag)
    const dow = (today.getDay() + 6) % 7; // ma=0
    const nextMonday = addDays(today, 7 - dow);
    return addDays(nextMonday, (wd + 6) % 7);
  }
  return addDays(today, diff);
}

function adjustHour(h: number, minutes: number, ctx: { ochtend: boolean; middag: boolean; avond: boolean }, explicitClock: boolean) {
  if (h >= 24) return null;
  if (ctx.ochtend) return h === 12 ? 0 : h;
  if ((ctx.middag || ctx.avond) && h < 12) return h + 12;
  // "om 3" zonder context = 15:00. Een klok-notatie als "03:00" laten we staan.
  if (!explicitClock && h >= 1 && h <= 6) return h + 12;
  void minutes;
  return h;
}

export function parseQuickAdd(input: string, now: Date = new Date()): ParseResult | null {
  const raw = input.trim();
  if (!raw) return null;
  const c = new Cursor(' ' + raw + ' ');

  let forceTask = false;
  let forceEvent = false;
  if (c.take(/^\s*(taak|todo|to-do|to do|task|\[\s?\]|-)\s*[:\-]?\s+/)) forceTask = true;
  else if (c.take(/^\s*(afspraak|event|agenda)\s*[:\-]?\s+/)) forceEvent = true;
  if (c.take(/\s!\s/)) forceTask = true;

  // Locatie: "@ kantoor" tot het einde (of tot een komma)
  let location: string | undefined;
  const loc = /\s@\s*([^,@]+?)\s*(?=,|$)/.exec(c.lower);
  if (loc) {
    location = c.text.substr(loc.index + loc[0].indexOf(loc[1]), loc[1].length).trim();
    c.take(/\s@\s*([^,@]+?)\s*(?=,|$)/);
  }

  let allDay = false;
  if (c.take(/\s(de\s+)?hele\s+dag\s|\sall[\s-]?day\s/)) allDay = true;

  const ctx = { ochtend: false, middag: false, avond: false };
  let date: Date | undefined;

  // Datumwoorden
  if (c.take(/\s(vanavond|tonight)\s/)) { date = startOfDay(now); ctx.avond = true; }
  else if (c.take(/\s(vanmiddag)\s/)) { date = startOfDay(now); ctx.middag = true; }
  else if (c.take(/\s(vanochtend|vanmorgen)\s/)) { date = startOfDay(now); ctx.ochtend = true; }
  else if (c.take(/\s(overmorgen)\s/)) { date = addDays(startOfDay(now), 2); }
  else if (c.take(/\s(morgen|tomorrow)(?=\s)/)) { date = addDays(startOfDay(now), 1); }
  else if (c.take(/\s(vandaag|today)\s/)) { date = startOfDay(now); }

  if (c.take(/\s'?s\s?ochtends\s|\s'?s\s?morgens\s|\sin de ochtend\s|\sam\s/)) ctx.ochtend = true;
  if (c.take(/\s'?s\s?middags\s|\sin de middag\s|\spm\s/)) ctx.middag = true;
  if (c.take(/\s'?s\s?avonds\s|\sin de avond\s/)) ctx.avond = true;

  if (!date) {
    let m = c.take(new RegExp(`\\s(?:over|in)\\s+${NUM_RE}\\s+(dag|dagen|week|weken|days?|weeks?)\\s`));
    if (m) {
      const n = num(m[1]);
      date = addDays(startOfDay(now), /^(week|weken|weeks?)$/.test(m[2]) ? n * 7 : n);
     
    }
  }
  if (!date) {
    const m = c.take(new RegExp(`\\s(?:(volgende|next)\\s+(?:week\\s+)?|(?:a\\.?s\\.?|aanstaande|op)\\s+)?(${WD_RE})\\.?(?:\\s+(volgende week|next week))?(?=[\\s,])`));
    if (m) {
      const forceNext = !!m[1] || !!m[3];
      date = nextWeekday(now, WEEKDAYS[m[2]], forceNext);
     
    }
  }
  if (!date && c.take(/\s(volgende week|next week)\s/)) {
    date = nextWeekday(now, 1, true);
   
  }
  if (!date) {
    // "12 december", "3 mrt 2027"
    const m = c.take(new RegExp(`\\s(\\d{1,2})\\s+(${MONTH_RE})\\.?(?:\\s+(\\d{4}))?(?=[\\s,])`));
    if (m) {
      const month = MONTHS.find(([re]) => re.test(m[2]))?.[1] ?? 0;
      date = makeDate(now, +m[1], month, m[3] ? +m[3] : undefined);
    }
  }
  if (!date) {
    // 12/12, 12/12/2026, 12-12-2026
    const m = c.take(/\s(\d{1,2})[/](\d{1,2})(?:[/](\d{2,4}))?(?=[\s,])|\s(\d{1,2})-(\d{1,2})-(\d{4})(?=[\s,])/);
    if (m) {
      const d = +(m[1] ?? m[4]);
      const mo = +(m[2] ?? m[5]) - 1;
      const y = m[3] ?? m[6];
      date = makeDate(now, d, mo, y ? (y.length === 2 ? 2000 + +y : +y) : undefined);
    }
  }

  // Tijden
  let startMin: number | undefined;
  let endMin: number | undefined;
  let explicitDuration: number | undefined;

  const T = '(\\d{1,2})(?:[:.](\\d{2})|u(\\d{2})?)?';
  const range = new RegExp(`\\s(?:van\\s+)?${T}\\s*(?:-|–|tot|t\\/m|until|to)\\s*${T}(?:\\s*uur)?(?=[\\s,])`);
  const rm = range.exec(c.lower);
  if (rm) {
    const hasClock = !!(rm[2] || rm[3] || rm[5] || rm[6] || /u/.test(rm[0]) || /van|tot/.test(rm[0]));
    const a = +rm[1];
    const b = +rm[4];
    const isDateLike = !hasClock && !date && a <= 31 && b <= 12 && /-/.test(rm[0]);
    if (!isDateLike && a < 24 && b <= 24) {
      c.take(range);
      const explicit = !!(rm[2] || rm[3]);
      const h1 = adjustHour(a, 0, ctx, explicit || a === 0);
      let h2 = adjustHour(b, 0, ctx, !!(rm[5] || rm[6]));
      if (h1 != null && h2 != null) {
        startMin = h1 * 60 + +(rm[2] ?? rm[3] ?? 0);
        // "2-4" → 14-16: eind volgt de middag-correctie van het begin
        if (h2 * 60 < startMin && b + 12 < 24 && b + 12 > h1) h2 = b + 12;
        endMin = h2 * 60 + +(rm[5] ?? rm[6] ?? 0);
        if (endMin <= startMin) endMin = startMin + 60;
      }
    } else if (isDateLike) {
      c.take(range);
      date = makeDate(now, a, b - 1);
    }
  }

  if (startMin == null) {
    let m: RegExpExecArray | null;
    if ((m = c.take(/\s(?:om\s+|at\s+)?(\d{1,2})[:.](\d{2})(?:\s*uur)?(?=[\s,])/))) {
      const h = adjustHour(+m[1], +m[2], ctx, true);
      if (h != null) startMin = h * 60 + +m[2];
    } else if ((m = c.take(new RegExp(`\\s(?:om\\s+)?half\\s+${NUM_RE}(?=[\\s,])`)))) {
      const h = adjustHour(num(m[1]) - 1 || 12, 30, ctx, false);
      if (h != null) startMin = h * 60 + 30;
    } else if ((m = c.take(new RegExp(`\\s(?:om\\s+)?kwart\\s+(over|voor)\\s+${NUM_RE}(?=[\\s,])`)))) {
      const base = num(m[2]);
      const h = adjustHour(m[1] === 'over' ? base : base - 1 || 12, 0, ctx, false);
      if (h != null) startMin = h * 60 + (m[1] === 'over' ? 15 : 45);
    } else if ((m = c.take(/\s(?:om\s+|at\s+)?(\d{1,2})u(\d{2})?(?=[\s,])/))) {
      // 14u, 9u30 — maar "1u" zonder 'om' kan ook een duur zijn
      const h = +m[1];
      const looksLikeDuration = !/om|at/.test(m[0]) && !m[2] && h <= 4 && !date && !ctx.avond && !ctx.middag;
      if (looksLikeDuration) explicitDuration = h * 60;
      else {
        const hh = adjustHour(h, 0, ctx, false);
        if (hh != null) startMin = hh * 60 + +(m[2] ?? 0);
      }
    } else if ((m = c.take(new RegExp(`\\s(?:om|at)\\s+${NUM_RE}(?:\\s*(?:uur|pm|am))?(?=[\\s,])`)))) {
      const h = adjustHour(num(m[1]), 0, ctx, false);
      if (h != null) startMin = h * 60;
    } else if ((m = c.take(/\s(\d{1,2})\s*(pm|am)(?=[\s,])/))) {
      let h = +m[1] % 12;
      if (m[2] === 'pm') h += 12;
      startMin = h * 60;
    } else if ((m = c.take(new RegExp(`\\s${NUM_RE}\\s+uur(?!\\s+lang)(?=[\\s,])`)))) {
      const h = adjustHour(num(m[1]), 0, ctx, false);
      if (h != null) startMin = h * 60;
    }
  }

  // Duur
  let m: RegExpExecArray | null;
  if ((m = c.take(/\s(?:voor\s+|duur\s+)?(\d+(?:[.,]\d+)?)\s*(?:min|mins|minuten|minuut|m)\b\.?/))) {
    explicitDuration = Math.round(parseFloat(m[1].replace(',', '.')));
  } else if (c.take(/\s(?:voor\s+)?anderhalf\s+uur\s/)) {
    explicitDuration = 90;
  } else if ((m = c.take(/\s(?:voor\s+)?(\d+[.,]\d+)\s*(?:uur|u|h|hours?)(?:\s+lang)?(?=[\s,])/))) {
    explicitDuration = Math.round(parseFloat(m[1].replace(',', '.')) * 60);
  } else if ((m = c.take(new RegExp(`\\s(?:voor\\s+)?${NUM_RE}\\s*(?:uur|u|h|hours?)\\s+lang(?=[\\s,])|\\svoor\\s+${NUM_RE}\\s*(?:uur|u|h|hours?)(?=[\\s,])`)))) {
    explicitDuration = num(m[1] ?? m[2]) * 60;
  } else if (startMin != null && (m = c.take(/\s(\d)\s*(?:u|h|uur)(?=[\s,])/))) {
    explicitDuration = +m[1] * 60;
  } else if (startMin != null && (m = c.take(/\s(\d)u(\d{2})(?=[\s,])/))) {
    explicitDuration = +m[1] * 60 + +m[2];
  }
  if (explicitDuration != null && (explicitDuration <= 0 || explicitDuration > 24 * 60)) explicitDuration = undefined;

  // Titel opschonen
  let title = c.text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;\-–]+|[\s,.:;\-–]+$/g, '')
    .replace(/^(om|op|van|tot|de|a\.s\.|aanstaande|on|at)\s+/i, '')
    .replace(/\s+(om|op|van|tot|on|at|voor)$/i, '')
    .trim();
  if (!title) title = location ?? (forceTask ? 'Nieuwe taak' : 'Nieuw item');
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const hasWhen = date != null || startMin != null;

  const asTask = forceTask || (!forceEvent && startMin == null && !allDay);
  if (asTask) {
    return {
      kind: 'task',
      title,
      due: date ? dayKey(date) : undefined,
      durationMin: explicitDuration ?? 30,
      location,
      hasWhen,
    };
  }

  const day = date ?? startOfDay(now);
  if (allDay || startMin == null) {
    return {
      kind: 'event',
      title,
      allDay: true,
      start: day,
      end: addDays(day, 1),
      location,
      hasWhen,
    };
  }
  let start = addMinutes(day, startMin);
  // Tijd vandaag al voorbij en geen datum genoemd → morgen
  if (!date && start.getTime() < now.getTime() - 30 * 60000) start = addDays(start, 1);
  const end = endMin != null ? addMinutes(startOfDay(start), endMin) : addMinutes(start, explicitDuration ?? 60);
  return { kind: 'event', title, start, end, allDay: false, location, durationMin: explicitDuration, hasWhen };
}

function makeDate(now: Date, d: number, month: number, year?: number): Date | undefined {
  if (d < 1 || d > 31 || month < 0 || month > 11) return undefined;
  let y = year ?? now.getFullYear();
  let dt = new Date(y, month, d);
  if (dt.getMonth() !== month) return undefined;
  if (year == null && dt.getTime() < startOfDay(now).getTime() - 7 * 86400000) dt = new Date(y + 1, month, d);
  return dt;
}

/* ------------------------------------------------------------------ */
/* Berichten → voorstellen                                              */
/* ------------------------------------------------------------------ */

export interface Extracted {
  kind: 'event' | 'task';
  title: string;
  start?: Date;
  end?: Date;
  allDay?: boolean;
  due?: string;
  location?: string;
  confidence: number;
  sentence: string;
}

const FILLER = [
  /\b(zullen|kunnen|kun|kan|wil|zou|zouden|gaan|moeten|moet)\s+(we|wij|je|jij|u|jullie)\b/gi,
  /\b(vergeet niet|niet vergeten|denk (je|jij) (er)?aan|herinnering|reminder|graag|even|alvast|nog|svp|aub|alsjeblieft|alstublieft|please)\b/gi,
  /\b(hoi|hey|hallo|hi|hee|ok[eé]?|top|super|groetjes|gr|xx+|x)\b/gi,
  /\b(heb je|heb jij|is het|lukt het|lukt)\b/gi,
  /\b(tijd|zin)\b(?=\s|$)/gi,
  /[?!]+/g,
];

const ACTION_RE = /\b(kun je|kan je|kunt u|wil je|zou je|vergeet niet|niet vergeten|denk je aan|moet(en)?|graag|deadline|uiterlijk|vóór|voor\s+(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|morgen|eind)|stuur|bel|regel|betaal|lever|check|please|can you|could you|don't forget)\b/i;
const MEET_RE = /\b(afspraak|meeting|overleg|vergadering|lunch|diner|eten|borrel|koffie|bellen|call|gesprek|feest|verjaardag|etentje|afspreken|zien we|ziens|langskomen|langs|bezoek|training|wedstrijd|les|tandarts|dokter|huisarts|kapper|sporten|bioscoop|film|concert|date)\b/i;

function cleanTitle(s: string) {
  let t = s;
  for (const re of FILLER) t = t.replace(re, ' ');
  t = t.replace(/\b(ik|je|jij|we|wij|me|mij|u)\b/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:;\-–]+|[\s,.:;\-–]+$/g, '').trim();
  if (t.length > 70) t = t.slice(0, 67).trimEnd() + '…';
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

export function extractFromText(text: string, now: Date = new Date()): Extracted[] {
  const out: Extracted[] = [];
  const sentences = text
    .replace(/\r/g, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3 && s.length < 400);

  for (const sentence of sentences) {
    const isAction = ACTION_RE.test(sentence);
    const isMeet = MEET_RE.test(sentence);
    // Deadlines: "uiterlijk vrijdag", "voor dinsdag" → taak met due
    const deadline = /\b(deadline|uiterlijk|vóór|voor)\b/i.test(sentence) && !isMeet;
    const p = parseQuickAdd(deadline ? 'taak ' + sentence : sentence, now);
    if (!p) continue;
    const title = cleanTitle(p.title.replace(/\b(deadline|uiterlijk|vóór)\b/gi, ' '));
    if (!title || title.length < 3) continue;

    if (p.kind === 'event' && !p.allDay && p.start && (isMeet || isAction || p.hasWhen)) {
      out.push({
        kind: 'event', title, start: p.start, end: p.end, allDay: false, location: p.location,
        confidence: isMeet ? 0.85 : 0.6, sentence,
      });
    } else if (p.kind === 'event' && p.allDay && isMeet && p.hasWhen) {
      out.push({ kind: 'event', title, start: p.start, end: p.end, allDay: true, confidence: 0.5, sentence });
    } else if (p.kind === 'task' && p.due && (isAction || isMeet || deadline)) {
      out.push({ kind: 'task', title, due: p.due, confidence: deadline ? 0.8 : 0.6, sentence });
    } else if (p.kind === 'task' && !p.due && isAction && /\b(kun je|kan je|kunt u|wil je|zou je|vergeet niet|niet vergeten|denk je aan|can you|could you|don't forget)\b/i.test(sentence)) {
      out.push({ kind: 'task', title, confidence: 0.45, sentence });
    }
  }
  return out;
}
