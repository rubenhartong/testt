/**
 * Eén centraal sleep-systeem voor muis en touch.
 * - Muis: slepen start na 4px beweging.
 * - Touch: lang indrukken (300ms) start slepen; eerder bewegen = gewoon scrollen.
 * Drop-doelen worden gevonden via data-attributen (data-day / data-dayhead / data-droptasks),
 * zodat hetzelfde mechanisme werkt voor afspraken én taken.
 */
import { create } from 'zustand';

export type DragItem =
  | { type: 'event'; id: string; mode: 'move' | 'resize'; grabOffsetMin: number; durationMin: number; title: string; color?: string; origDay: string; origStartMin: number }
  | { type: 'task'; id: string; durationMin: number; title: string };

export type DropTarget =
  | { kind: 'slot'; day: string; startMin: number; endMin: number }
  | { kind: 'allday'; day: string }
  | { kind: 'tasks' }
  | null;

interface DragState {
  item: DragItem | null;
  target: DropTarget;
  x: number;
  y: number;
  lastDropAt: number;
}

export const useDrag = create<DragState>(() => ({ item: null, target: null, x: 0, y: 0, lastDropAt: 0 }));

type DropHandler = (item: DragItem, target: Exclude<DropTarget, null>) => void;
let dropHandler: DropHandler | null = null;
export function setDropHandler(h: DropHandler) {
  dropHandler = h;
}

const SNAP = 15;

// Altijd geregistreerd (passive:false) zodat we op iOS/Android scrollen kunnen blokkeren tijdens het slepen.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'touchmove',
    (e) => {
      if (useDrag.getState().item) e.preventDefault();
    },
    { passive: false },
  );
}

function hitTest(x: number, y: number, item: DragItem): DropTarget {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el) return null;
  const col = el.closest<HTMLElement>('[data-day]');
  if (col) {
    const rect = col.getBoundingClientRect();
    const startHour = Number(col.dataset.starthour) || 0;
    const endHour = Number(col.dataset.endhour) || 24;
    const pxPerMin = Number(col.dataset.pxpermin) || 1;
    const raw = (y - rect.top) / pxPerMin + startHour * 60;
    const min0 = startHour * 60;
    const max0 = endHour * 60;
    if (item.type === 'event' && item.mode === 'resize') {
      // Formaat wijzigen blijft op de oorspronkelijke dag; alleen de eindtijd verandert
      const s0 = item.origStartMin;
      const sameCol = col.dataset.day === item.origDay;
      const endRaw = sameCol ? raw : raw < s0 ? s0 + SNAP : max0;
      return { kind: 'slot', day: item.origDay, startMin: s0, endMin: clamp(Math.round(endRaw / SNAP) * SNAP, s0 + SNAP, Math.max(max0, s0 + SNAP)) };
    }
    const grab = item.type === 'event' ? item.grabOffsetMin : 0;
    const dur = Math.max(SNAP, item.durationMin);
    let start = Math.round((raw - grab) / SNAP) * SNAP;
    start = clamp(start, min0, Math.max(min0, max0 - dur));
    return { kind: 'slot', day: col.dataset.day!, startMin: start, endMin: start + dur };
  }
  const head = el.closest<HTMLElement>('[data-dayhead]');
  if (head) return { kind: 'allday', day: head.dataset.dayhead! };
  if (el.closest('[data-droptasks]')) return { kind: 'tasks' };
  return null;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

let autoScrollTimer: ReturnType<typeof setInterval> | null = null;

function begin(item: DragItem, x: number, y: number) {
  useDrag.setState({ item, x, y, target: hitTest(x, y, item) });
  document.body.classList.add('dragging');
  try {
    navigator.vibrate?.(12);
  } catch { /* ignore */ }

  const move = (e: PointerEvent) => {
    const it = useDrag.getState().item;
    if (!it) return;
    useDrag.setState({ x: e.clientX, y: e.clientY, target: hitTest(e.clientX, e.clientY, it) });
  };
  const end = (e: PointerEvent) => finish(e.type === 'pointerup');
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(false);
  };
  const finish = (commit: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', key);
    if (autoScrollTimer) clearInterval(autoScrollTimer);
    autoScrollTimer = null;
    document.body.classList.remove('dragging');
    const { item: it, target } = useDrag.getState();
    useDrag.setState({ item: null, target: null, lastDropAt: Date.now() });
    if (commit && it && target && dropHandler) {
      try {
        dropHandler(it, target);
      } catch (err) {
        console.error('Drop mislukt', err);
      }
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', key);

  // Automatisch scrollen bij de randen van het raster
  autoScrollTimer = setInterval(() => {
    const { x: px, y: py, item: it } = useDrag.getState();
    if (!it) return;
    const scroller = document.querySelector<HTMLElement>('[data-scroll]');
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    if (px < r.left || px > r.right) return;
    const edge = 48;
    let dy = 0;
    if (py < r.top + edge && py > r.top - 80) dy = -Math.ceil((r.top + edge - py) / 4);
    else if (py > r.bottom - edge) dy = Math.ceil((py - (r.bottom - edge)) / 4);
    if (dy) {
      scroller.scrollTop += dy;
      useDrag.setState({ target: hitTest(px, py, it) });
    }
  }, 16);
}

/**
 * Koppel aan onPointerDown van een sleepbaar element.
 * `onTap` wordt aangeroepen bij een gewone tik/klik (geen sleep).
 */
export function pointerDownDrag(e: React.PointerEvent, makeItem: (clientY: number) => DragItem | null, onTap?: () => void) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  e.stopPropagation();
  const isTouch = e.pointerType !== 'mouse';
  const sx = e.clientX;
  const sy = e.clientY;
  let started = false;
  let cancelled = false;
  let lx = sx;
  let ly = sy;

  const cleanup = () => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  const start = () => {
    if (started || cancelled) return;
    const item = makeItem(sy);
    cleanup();
    if (!item) return;
    started = true;
    begin(item, lx, ly);
  };
  const move = (ev: PointerEvent) => {
    lx = ev.clientX;
    ly = ev.clientY;
    const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
    if (isTouch) {
      if (dist > 10) {
        cancelled = true; // gebruiker scrollt
        cleanup();
      }
    } else if (dist > 4) start();
  };
  const up = () => {
    cleanup();
    if (!started && !cancelled) onTap?.();
  };
  const cancel = () => {
    cancelled = true;
    cleanup();
  };
  const timer = isTouch ? setTimeout(start, 300) : undefined;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

export const recentlyDropped = () => Date.now() - useDrag.getState().lastDropAt < 350;
