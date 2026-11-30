import { useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { nl } from 'date-fns/locale';
import { parseQuickAdd, type ParseResult } from '../lib/parser';
import { fromDayKey } from '../lib/time';

interface Props {
  onSubmit(r: ParseResult): void;
  autoFocus?: boolean;
}

export function describe(r: ParseResult): string {
  if (r.kind === 'task') {
    return `Taak${r.due ? ` · deadline ${format(fromDayKey(r.due), 'EEE d MMM', { locale: nl })}` : ''}`;
  }
  if (r.allDay && r.start) return `Hele dag · ${format(r.start, 'EEE d MMM', { locale: nl })}`;
  if (r.start && r.end) return `${format(r.start, 'EEE d MMM HH:mm', { locale: nl })}–${format(r.end, 'HH:mm')}${r.location ? ` · ${r.location}` : ''}`;
  return '';
}

export function QuickAdd({ onSubmit, autoFocus }: Props) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const recRef = useRef<any>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => {
    try {
      return parseQuickAdd(text);
    } catch {
      return null;
    }
  }, [text]);

  const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

  useEffect(() => () => recRef.current?.abort?.(), []);

  // Sneltoets: "n" of "/" focust het invoerveld
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey) return;
      if (e.key === 'n' || e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const submit = () => {
    if (!parsed) return;
    onSubmit(parsed);
    setText('');
  };

  const toggleMic = () => {
    if (!SR) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'nl-NL';
      rec.interimResults = true;
      rec.onresult = (e: any) => {
        const t = Array.from(e.results).map((r: any) => r[0].transcript).join('');
        setText(t);
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <form
      className="quickadd"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="qa-row">
        <span className="qa-plus">+</span>
        <input
          ref={inputRef}
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => setText(e.target.value)}
          placeholder="Typ iets: 'morgen 14:00 tandarts' of 'taak boodschappen vrijdag'"
          aria-label="Nieuw item"
          enterKeyHint="done"
        />
        {SR && (
          <button type="button" className={`icon-btn ${listening ? 'rec' : ''}`} onClick={toggleMic} title="Inspreken" aria-label="Inspreken">
            {listening ? '■' : '🎤'}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={!parsed}>
          Toevoegen
        </button>
      </div>
      {parsed && text.trim() && (
        <div className="qa-preview">
          <span className={`badge ${parsed.kind}`}>{parsed.kind === 'task' ? 'Taak' : 'Afspraak'}</span>
          <strong>{parsed.title}</strong>
          <span className="muted">{describe(parsed)}</span>
        </div>
      )}
    </form>
  );
}
