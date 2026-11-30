export interface CalEvent {
  id: string;
  title: string;
  /** ISO datetime (lokale tijd met offset) of YYYY-MM-DD bij hele-dag */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  notes?: string;
  color?: string;
  /** Google Calendar event-id */
  googleId?: string;
  /** Gekoppelde taak (tijdsblok voor een taak) */
  taskId?: string;
  /** Alleen-lezen events (bijv. gedeelde agenda waar je geen schrijfrechten op hebt) */
  readOnly?: boolean;
  recurring?: boolean;
  updatedAt: number;
}

export interface Task {
  id: string;
  title: string;
  notes?: string;
  /** YYYY-MM-DD */
  due?: string;
  done: boolean;
  /** Geschatte duur in minuten (voor inplannen) */
  durationMin: number;
  googleId?: string;
  updatedAt: number;
}

export type SuggestionKind = 'event' | 'task' | 'schedule-task' | 'break' | 'prep' | 'travel' | 'warning';

export interface Suggestion {
  /** Deterministisch id zodat weggeklikte voorstellen niet terugkomen */
  id: string;
  kind: SuggestionKind;
  title: string;
  reason: string;
  /** Bron, bijv. "Mail van Piet" of "Je agenda" */
  source: string;
  event?: Omit<CalEvent, 'id' | 'updatedAt'>;
  task?: Omit<Task, 'id' | 'updatedAt'>;
  /** Voor schedule-task: welke taak + tijdslot */
  taskId?: string;
  score: number;
}

export interface Message {
  id: string;
  source: 'gmail' | 'plakken' | 'gedeeld';
  from?: string;
  subject?: string;
  text: string;
  /** epoch ms */
  date: number;
  /** Al geanalyseerd door Claude (resultaat in aiSuggestions) */
  aiDone?: boolean;
}

export type OutboxOp =
  | { kind: 'event'; id: string; action: 'upsert' | 'delete'; googleId?: string; attempts: number; lastError?: string }
  | { kind: 'task'; id: string; action: 'upsert' | 'delete'; googleId?: string; attempts: number; lastError?: string };

export interface Settings {
  googleClientId: string;
  anthropicKey: string;
  dayStartHour: number;
  dayEndHour: number;
  workStartHour: number;
  workEndHour: number;
  useGmail: boolean;
}
