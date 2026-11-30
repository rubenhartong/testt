import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addMinutes, format, isToday, startOfDay } from 'date-fns';
import { nl } from 'date-fns/locale';
import type { CalEvent, Task } from '../types';
import { dayKey, eventEnd, eventStart, eventsOnDay, minutesOfDay } from '../lib/time';
import { pointerDownDrag, recentlyDropped, useDrag } from '../lib/drag';

interface Props {
  days: Date[];
  events: CalEvent[];
  tasks: Task[];
  startHour: number;
  endHour: number;
  compact: boolean;
  onHeaderTap(day: Date): void;
  onCreateAt(start: Date): void;
  onOpenEvent(e: CalEvent): void;
  onOpenTask(t: Task): void;
  onToggleTask(t: Task): void;
  onSwipe(dir: 1 | -1): void;
}

interface Placed {
  e: CalEvent;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/** Overlappende afspraken naast elkaar zetten. */
function layoutDay(events: CalEvent[], day: Date, startHour: number, endHour: number): Placed[] {
  const ds = startOfDay(day);
  const items = events
    .filter((e) => !e.allDay)
    .map((e) => {
      const s = Math.max(eventStart(e).getTime(), addMinutes(ds, startHour * 60).getTime());
      const en = Math.min(eventEnd(e).getTime(), addMinutes(ds, endHour * 60).getTime());
      return { e, s, en: Math.max(en, s + 15 * 60000) };
    })
    .filter((x) => x.en > x.s && x.s < addMinutes(ds, endHour * 60).getTime())
    .sort((a, b) => a.s - b.s || b.en - a.en);

  const out: Placed[] = [];
  let cluster: { x: (typeof items)[number]; lane: number }[] = [];
  let clusterEnd = 0;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) {
      out.push({
        e: c.x.e,
        top: (c.x.s - ds.getTime()) / 60000 - startHour * 60,
        height: (c.x.en - c.x.s) / 60000,
        lane: c.lane,
        lanes,
      });
    }
    cluster = [];
  };
  for (const x of items) {
    if (cluster.length && x.s >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.x.en > x.s).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ x, lane });
    clusterEnd = Math.max(clusterEnd, x.en);
  }
  if (cluster.length) flush();
  return out;
}

export function TimeGrid(p: Props) {
  const hourH = p.compact ? 44 : 52;
  const pxPerMin = hourH / 60;
  const hours = useMemo(() => Array.from({ length: p.endHour - p.startHour }, (_, i) => p.startHour + i), [p.startHour, p.endHour]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useDrag();
  const [now, setNow] = useState(() => new Date());
  const tasksById = useMemo(() => new Map(p.tasks.map((t) => [t.id, t])), [p.tasks]);

  useEffect(() => {
    const iv = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(iv);
  }, []);

  // Eerste keer: scroll naar ~1 uur voor nu (of 8:00)
  const didScroll = useRef(false);
  useLayoutEffect(() => {
    if (didScroll.current || !scrollRef.current) return;
    didScroll.current = true;
    const target = Math.max(p.startHour * 60, Math.min(minutesOfDay(new Date()) - 60, 17 * 60));
    scrollRef.current.scrollTop = Math.max(0, (Math.max(target, 8 * 60) - p.startHour * 60) * pxPerMin - 8);
  }, [p.startHour, pxPerMin]);

  // Swipe links/rechts om te bladeren (niet tijdens slepen)
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    swipe.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || useDrag.getState().item || recentlyDropped()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50 && Date.now() - s.t < 600) p.onSwipe(dx < 0 ? 1 : -1);
  };

  const maxAllDay = p.compact && p.days.length > 1 ? 2 : 6;

  return (
    <div className={`grid-wrap ${p.compact ? 'compact' : ''}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {/* Kop met dagen + hele-dag strook */}
      <div className="grid-head" style={{ gridTemplateColumns: `var(--gutter) repeat(${p.days.length}, minmax(0, 1fr))` }}>
        <div />
        {p.days.map((d) => {
          const k = dayKey(d);
          const allDay = eventsOnDay(p.events, d).filter((e) => e.allDay);
          const dueTasks = p.tasks.filter((t) => t.due === k && !t.done);
          const items = [...allDay.map((e) => ({ e })), ...dueTasks.map((t) => ({ t }))];
          const hover = drag.target?.kind === 'allday' && drag.target.day === k;
          return (
            <div key={k} className={`day-head ${isToday(d) ? 'today' : ''} ${hover ? 'drop-hover' : ''}`} data-dayhead={k}>
              <button className="day-head-btn" onClick={() => p.onHeaderTap(d)} title="Bekijk deze dag">
                <span className="dow">{format(d, p.compact && p.days.length > 1 ? 'EEEEEE' : 'EEEE', { locale: nl })}</span>
                <span className="dom">{format(d, 'd')}</span>
              </button>
              <div className="allday">
                {items.slice(0, maxAllDay).map((it) =>
                  'e' in it && it.e ? (
                    <div
                      key={it.e.id}
                      className="chip ev"
                      style={it.e.color ? { background: it.e.color } : undefined}
                      onClick={() => p.onOpenEvent(it.e!)}
                    >
                      {it.e.title}
                    </div>
                  ) : 't' in it && it.t ? (
                    <div
                      key={it.t.id}
                      className="chip task"
                      onPointerDown={(e) =>
                        pointerDownDrag(e, () => ({ type: 'task', id: it.t!.id, durationMin: it.t!.durationMin || 30, title: it.t!.title }), () => p.onOpenTask(it.t!))
                      }
                      onContextMenu={(e) => e.preventDefault()}
                      title="Sleep naar een tijd om in te plannen"
                    >
                      <span
                        className="chk"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onToggleTask(it.t!);
                        }}
                      />
                      {it.t.title}
                    </div>
                  ) : null,
                )}
                {items.length > maxAllDay && (
                  <button className="chip more" onClick={() => p.onHeaderTap(d)}>
                    +{items.length - maxAllDay}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid-scroll" ref={scrollRef} data-scroll>
        <div className="grid-body" style={{ gridTemplateColumns: `var(--gutter) repeat(${p.days.length}, minmax(0, 1fr))`, height: hours.length * hourH }}>
          <div className="gutter">
            {hours.map((h) => (
              <div key={h} className="hour-label" style={{ height: hourH }}>
                {h === p.startHour ? '' : `${String(h).padStart(2, '0')}:00`}
              </div>
            ))}
          </div>
          {p.days.map((d) => {
            const k = dayKey(d);
            const placed = layoutDay(eventsOnDay(p.events, d), d, p.startHour, p.endHour);
            const preview = drag.item && drag.target?.kind === 'slot' && drag.target.day === k ? drag.target : null;
            const nowMin = minutesOfDay(now);
            return (
              <div
                key={k}
                className={`day-col ${isToday(d) ? 'today' : ''}`}
                data-day={k}
                data-starthour={p.startHour}
                data-endhour={p.endHour}
                data-pxpermin={pxPerMin}
                style={{ backgroundSize: `100% ${hourH}px` }}
                onClick={(e) => {
                  if (recentlyDropped() || e.target !== e.currentTarget) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const min = Math.floor(((e.clientY - rect.top) / pxPerMin + p.startHour * 60) / 30) * 30;
                  p.onCreateAt(addMinutes(startOfDay(d), min));
                }}
              >
                {placed.map(({ e, top, height, lane, lanes }) => {
                  const task = e.taskId ? tasksById.get(e.taskId) : undefined;
                  const dragging = drag.item?.type === 'event' && drag.item.id === e.id;
                  const short = height < 40;
                  const s = eventStart(e);
                  return (
                    <div
                      key={e.id}
                      className={`event ${e.taskId ? 'is-task' : ''} ${task?.done ? 'done' : ''} ${e.readOnly ? 'ro' : ''} ${dragging ? 'ghosted' : ''} ${short ? 'short' : ''}`}
                      style={{
                        top: top * pxPerMin,
                        height: Math.max(height * pxPerMin - 2, 16),
                        left: `calc(${(lane / lanes) * 100}% + 1px)`,
                        width: `calc(${100 / lanes}% - 3px)`,
                        ...(e.color ? { background: e.color } : {}),
                      }}
                      onPointerDown={(ev) => {
                        const rect = ev.currentTarget.getBoundingClientRect();
                        pointerDownDrag(
                          ev,
                          (clientY) => {
                            if (e.readOnly) return null;
                            const grab = Math.max(0, (clientY - rect.top) / pxPerMin);
                            const dur = Math.max(15, (eventEnd(e).getTime() - s.getTime()) / 60000);
                            return { type: 'event', id: e.id, mode: 'move', grabOffsetMin: Math.min(grab, dur), durationMin: dur, title: e.title, color: e.color, origDay: k, origStartMin: minutesOfDay(s) };
                          },
                          () => p.onOpenEvent(e),
                        );
                      }}
                      onContextMenu={(ev) => ev.preventDefault()}
                    >
                      <div className="ev-title">
                        {e.taskId && <span className="ev-check">{task?.done ? '✓' : '○'}</span>}
                        {e.title}
                      </div>
                      {!short && (
                        <div className="ev-time">
                          {format(s, 'HH:mm')}–{format(eventEnd(e), 'HH:mm')}
                          {e.location && !p.compact ? ` · ${e.location}` : ''}
                        </div>
                      )}
                      {!e.readOnly && (
                        <div
                          className="resize"
                          onPointerDown={(ev) =>
                            pointerDownDrag(ev, () => ({
                              type: 'event', id: e.id, mode: 'resize', grabOffsetMin: 0,
                              durationMin: (eventEnd(e).getTime() - s.getTime()) / 60000, title: e.title, origDay: dayKey(s), origStartMin: minutesOfDay(s),
                            }))
                          }
                        />
                      )}
                    </div>
                  );
                })}
                {preview && (
                  <div
                    className="event preview"
                    style={{
                      top: (preview.startMin - p.startHour * 60) * pxPerMin,
                      height: Math.max((preview.endMin - preview.startMin) * pxPerMin - 2, 16),
                      left: 1,
                      width: 'calc(100% - 3px)',
                    }}
                  >
                    <div className="ev-title">{drag.item!.title}</div>
                    <div className="ev-time">
                      {fmtMin(preview.startMin)}–{fmtMin(preview.endMin)}
                    </div>
                  </div>
                )}
                {isToday(d) && nowMin >= p.startHour * 60 && nowMin <= p.endHour * 60 && (
                  <div className="now-line" style={{ top: (nowMin - p.startHour * 60) * pxPerMin }} />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const fmtMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
