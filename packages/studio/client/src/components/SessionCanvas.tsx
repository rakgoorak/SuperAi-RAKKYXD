import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Columns2, Maximize2, MoreHorizontal, Plus, Square, X } from 'lucide-react';
// The terminal (xterm) loads only when a terminal is shown, keeping it out of the startup bundle.
const TerminalPane = lazy(() => import('./TerminalPane').then((module) => ({ default: module.TerminalPane })));
import { SessionEnded } from './SessionEnded';
import type { Session } from '../api';
import { paneView, type PaneView } from '../paneView';
import { ProviderBadge } from './ProviderBadge';
import { RoomDot } from './RoomState';
import { roomState } from '../roomState';
import type { RoomAction } from './RoomMenu';
import { tr } from '../i18n';

export type CanvasLayout = 'auto' | 'tabs' | 'stack' | 'split' | '3' | '4';
export function canvasColumns(layout: CanvasLayout, count: number, width: number) {
  const requested = layout === 'auto' ? (count <= 4 ? Math.ceil(Math.sqrt(count)) : count <= 6 ? 3 : 4)
    : layout === 'split' ? 2 : layout === '3' ? 3 : layout === '4' ? 4 : 1;
  // A chat narrower than this cannot be read, so a small window gets fewer columns than asked for.
  const narrowest = layout === 'split' ? 450 : layout === 'auto' ? 320 : 240;
  return Math.max(1, Math.min(requested, count || 1, Math.floor(width / narrowest) || 1));
}
function stored<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
interface Props {
  sessions: Session[]; workspaceId: string; selected: string; layout: CanvasLayout;
  zoomed: boolean; active: boolean;
  hiddenIds?: string[];
  /** Rooms that finished while the user looked elsewhere. */
  finished: Set<string>;
  /** The room being dragged from the side bar. */
  incoming: string;
  select: (id: string) => void; zoom: (id: string) => void;
  /** Takes a room off the screen. It stays in the side bar with its conversation. */
  hide: (id: string) => void;
  /** Shows a room next to the one on screen. */
  beside: (id: string, side: 'left' | 'right') => void;
  /** Opens the room's menu at a point on screen. */
  menu: (id: string, at: { x: number; y: number }, extra?: RoomAction[]) => void;
  showOne: () => void; showSeveral: () => void; arrange: (layout: CanvasLayout) => void;
  close: (id: string) => void; restart: (id: string) => void; newChat: () => void; refresh: () => void;
  switchView: (id: string, view: PaneView) => void;
  onError: (message: string) => void;
  rename: (id: string, name: string) => Promise<void>;
}
export function SessionCanvas({ sessions, workspaceId, selected, layout, zoomed, active, hiddenIds = [], finished, incoming, select, zoom, hide, beside, menu, showOne, showSeveral, arrange, close, restart, newChat, refresh, onError, switchView, rename }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [order, setOrder] = useState<string[]>(() => {
    const value = stored<unknown>('superai-pane-order', []);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  });
  const [names, setNames] = useState<Record<string, string>>(() => {
    const value = stored<unknown>('superai-pane-names', {});
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string')) : {};
  });
  const [editing, setEditing] = useState('');
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  useEffect(() => { setEditing(''); setName(''); }, [workspaceId]);
  const saveName = async (id: string) => {
    if (renaming) return;
    setRenaming(true);
    try {
      await rename(id, name.trim());
      setNames(current => { const next = { ...current }; delete next[id]; return next; });
      setEditing('');
    } catch (error) { onError((error as Error).message); }
    finally { setRenaming(false); }
  };
  useEffect(() => {
    const edit = (event: Event) => {
      const session = sessions.find(item => item.id === (event as CustomEvent<string>).detail);
      if (session && active) { setName(session.name); setEditing(session.id); }
    };
    window.addEventListener('superai:rename-session', edit);
    return () => window.removeEventListener('superai:rename-session', edit);
  }, [sessions, active]);
  const [weights, setWeights] = useState<Record<string, number[]>>(() => {
    const value = stored<unknown>('superai-pane-sizes', {});
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => Array.isArray(v) && v.every(n => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 100))) : {};
  });
  const resizeCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => resizeCleanup.current?.(), []);
  const dragging = useRef('');
  const hiddenSet = new Set(hiddenIds);
  const allOrdered = [...sessions].sort((a, b) => {
    const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
    return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
  });
  const ordered = allOrdered.filter(s => !hiddenSet.has(s.id));
  const grid = layout !== 'tabs' && !zoomed;
  const columns = canvasColumns(layout, ordered.length, width);
  const rows = Math.ceil((ordered.length || 1) / columns);
  const signature = `${workspaceId}:${layout}:${columns}:${rows}`;
  const cols = weights[signature + ':x']?.length === columns ? weights[signature + ':x'] : Array(columns).fill(1);
  const rowSizes = weights[signature + ':y']?.length === rows ? weights[signature + ':y'] : Array(rows).fill(1);
  const fitted = grid && !['stack', 'split'].includes(layout) && ordered.length > 0;
  useEffect(() => {
    if (!area.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(area.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('superai-pane-order', JSON.stringify(order));
      localStorage.setItem('superai-pane-names', JSON.stringify(names));
      localStorage.setItem('superai-pane-sizes', JSON.stringify(weights));
    } catch { onError(tr("บันทึกการจัดวางบนเครื่องไม่ได้ กรุณาตรวจพื้นที่จัดเก็บ")); }
  }, [order, names, weights, onError]);
  useEffect(() => {
    if (grid && active && !hiddenSet.has(selected)) document.getElementById(`session-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [grid, active, selected, hiddenIds]);
  const title = (s: Session) => names[s.id] || s.name;
  // A room opened next to another one takes the place the user chose.
  const orderedIds = useRef<string[]>([]);
  orderedIds.current = allOrdered.map(s => s.id);
  useEffect(() => {
    const place = (event: Event) => {
      const { id, next, side } = (event as CustomEvent<{ id: string; next: string; side: 'left' | 'right' }>).detail;
      const ids = orderedIds.current.filter(item => item !== id), at = ids.indexOf(next);
      if (at < 0) return;
      ids.splice(side === 'left' ? at : at + 1, 0, id);
      setOrder(current => [...current.filter(item => !ids.includes(item)), ...ids]);
    };
    window.addEventListener('superai:place-room', place);
    return () => window.removeEventListener('superai:place-room', place);
  }, []);
  // Ctrl+1 … Ctrl+9 jump between the rooms on screen.
  const jump = useRef<(index: number) => void>(() => {});
  jump.current = index => { const room = ordered[index]; if (room) select(room.id); };
  useEffect(() => {
    if (!active) return;
    const keys = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      event.preventDefault(); jump.current(Number(event.key) - 1);
    };
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  }, [active]);
  const reorder = (from: string, to: string) => {
    if (from === to) return;
    const ids = ordered.map(s => s.id), start = ids.indexOf(from), end = ids.indexOf(to);
    if (start < 0 || end < 0) return;
    ids.splice(start, 1); ids.splice(end, 0, from);
    setOrder(current => [...current.filter(id => !ids.includes(id)), ...ids]);
  };
  const adjust = (axis: 'x' | 'y', index: number, delta: number, initial = axis === 'x' ? cols : rowSizes) => {
    const next = [...initial];
    const sum = next[index] + next[index + 1];
    next[index] = Math.max(sum * .15, Math.min(sum * .85, initial[index] + delta));
    next[index + 1] = sum - next[index];
    setWeights(current => ({ ...current, [signature + ':' + axis]: next }));
  };
  const resize = (event: React.PointerEvent, axis: 'x' | 'y', index: number) => {
    event.preventDefault();
    resizeCleanup.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const initial = [...(axis === 'x' ? cols : rowSizes)];
    const start = axis === 'x' ? event.clientX : event.clientY;
    const length = axis === 'x' ? area.current!.clientWidth : area.current!.clientHeight;
    const move = (e: PointerEvent) => adjust(axis, index, ((axis === 'x' ? e.clientX : e.clientY) - start) / length * initial.reduce((a, b) => a + b, 0), initial);
    const done = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done); resizeCleanup.current = null; };
    resizeCleanup.current = done;
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', done); window.addEventListener('pointercancel', done);
  };
  const separator = (axis: 'x' | 'y', sizes: number[]) => sizes.slice(0, -1).map((_, i) => {
    const percent = sizes.slice(0, i + 1).reduce((a, b) => a + b, 0) / sizes.reduce((a, b) => a + b, 0) * 100;
    return <div key={axis + i} className={`pane-splitter ${axis}`} role="separator" tabIndex={0}
      aria-label={tr`ปรับ${axis === 'x' ? tr("ความกว้างคอลัมน์") : tr("ความสูงแถว")} ${i + 1}`}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}
      style={axis === 'x' ? { left: `${percent}%` } : { top: `${percent}%` }}
      onPointerDown={e => resize(e, axis, i)} onKeyDown={e => {
        if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
          e.preventDefault(); adjust(axis, i, ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -.1 : .1);
        }
      }} />;
  });
  const renameForm = (s: Session, className: string) => <form className={className} onSubmit={event => { event.preventDefault(); void saveName(s.id); }}>
    <input autoFocus aria-label={tr("ชื่อห้องใหม่")} maxLength={60} value={name} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !renaming) { event.stopPropagation(); setEditing(''); } }} />
    <button disabled={renaming || !name.trim()} type="submit">{tr("บันทึกชื่อ")}</button><button type="button" disabled={renaming} onClick={() => setEditing('')}>{tr("ยกเลิก")}</button>
  </form>;
  const openMenu = (event: React.MouseEvent, s: Session, extra?: RoomAction[]) => {
    event.preventDefault();
    const button = event.type === 'click' ? event.currentTarget.getBoundingClientRect() : null;
    menu(s.id, button ? { x: button.left, y: button.bottom + 4 } : { x: event.clientX, y: event.clientY }, extra);
  };
  // Only what needs an answer is called out; who is working shows on the rooms themselves.
  const waiting = sessions.filter(s => s.activity === 'waiting' && s.id !== selected);
  // A tab dragged down onto the canvas opens next to the room on screen, like one dragged from the side bar.
  const [tabDrag, setTabDrag] = useState('');
  const [over, setOver] = useState('');
  const guest = incoming || (tabDrag !== selected ? tabDrag : '');
  const known = sessions.some(s => s.id === guest);
  const dropping = active && !!guest && guest !== selected && !(grid && ordered.some(s => s.id === guest));
  useEffect(() => { if (!dropping) setOver(''); }, [dropping]);
  const dragStart = (event: React.DragEvent, s: Session) => {
    dragging.current = s.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-superai-room', s.id);
  };
  const moves = (id: string, index: number): RoomAction[] => ordered.length < 2 ? [] : [
    { label: tr("ย้ายไปก่อนหน้า"), icon: ArrowLeft, disabled: index <= 0, run: () => reorder(id, ordered[index - 1].id), line: true },
    { label: tr("ย้ายไปถัดไป"), icon: ArrowRight, disabled: index >= ordered.length - 1, run: () => reorder(id, ordered[index + 1].id) },
  ];
  const dropOn = (event: React.DragEvent, target: string) => { event.preventDefault(); reorder(dragging.current, target); dragging.current = ''; };
  return <div className="session-canvas" ref={area}>
    <div className="room-bar">
      {grid ? <strong className="room-bar-title">{tr`เปิดอยู่ ${ordered.length} ห้อง`}</strong> : <div className="session-tabs">
        {ordered.map((s, index) => <div key={s.id} className={`session-tab ${s.id === selected ? 'active' : ''}`} draggable={editing !== s.id}
          onDragStart={event => { dragStart(event, s); setTimeout(() => setTabDrag(s.id)); }} onDragEnd={() => { dragging.current = ''; setTabDrag(''); }}
          onDragOver={event => event.preventDefault()} onDrop={event => dropOn(event, s.id)}
          onContextMenu={event => openMenu(event, s)} onAuxClick={event => { if (event.button === 1) { event.preventDefault(); hide(s.id); } }}>
          {editing === s.id ? renameForm(s, 'session-rename-inline') : <button className="tab-name" onClick={() => select(s.id)} title={`${title(s)}${index < 9 ? ` · Ctrl+${index + 1}` : ''}`}><ProviderBadge provider={s.agentType} compact /><span>{title(s)}</span><RoomDot state={roomState(s, finished.has(s.id))} /></button>}
          <button className="tab-more" aria-haspopup="menu" title={tr`ตัวเลือกของ ${title(s)}`} aria-label={tr`ตัวเลือกของ ${title(s)}`} onClick={event => openMenu(event, s)}><MoreHorizontal size={14} /></button>
          <button className="tab-close" title={tr`ปิด ${title(s)} จากหน้าจอ`} aria-label={tr`ปิด ${title(s)} จากหน้าจอ`} onClick={() => hide(s.id)}><X size={13} /></button>
        </div>)}
      </div>}
      <button className="icon-button room-new" title={tr("แชตใหม่ในโปรเจกต์นี้")} aria-label={tr("แชตใหม่ในโปรเจกต์นี้")} onClick={newChat}><Plus size={15} /></button>
      <div className="room-bar-side">
        {waiting.length > 0 && <button className="room-bar-state waiting" title={tr("ไปที่ห้องที่รอคุณตอบ")} onClick={() => select(waiting[0].id)}><RoomDot state="waiting" /><span>{waiting.length === 1 ? title(waiting[0]) : tr`${waiting.length} ห้อง`}</span>{tr("รอคุณตอบ")}</button>}
        {grid && ordered.length > 1 && <label className="room-arrange"><span>{tr("จัดเรียง")}</span>
          <select aria-label={tr("จัดเรียงห้อง")} value={layout} onChange={event => arrange(event.target.value as CanvasLayout)}>
            <option value="auto">{tr("พอดีจอ")}</option><option value="split">{tr("2 คอลัมน์ เลื่อนลงดู")}</option><option value="stack">{tr("เรียงลงมา เลื่อนลงดู")}</option><option value="3">{tr("3 คอลัมน์")}</option><option value="4">{tr("4 คอลัมน์")}</option>
          </select></label>}
        {sessions.length > 1 && <div className="room-view-switch" role="group" aria-label={tr("ดูทีละห้องหรือหลายห้อง")}>
          <button type="button" aria-pressed={!grid} title={tr("ดูทีละห้องเต็มพื้นที่")} onClick={showOne}><Square size={13} /><span>{tr("ทีละห้อง")}</span></button>
          <button type="button" aria-pressed={grid} title={tr("ดูหลายห้องพร้อมกันในหน้าจอเดียว")} onClick={showSeveral}><Columns2 size={13} /><span>{tr("หลายห้อง")}</span></button>
        </div>}
      </div>
    </div>
    <div className={`tile-surface ${fitted ? 'fitted' : ''}`}>
      <div className={`terminal-layout ${grid ? `grid ${layout} ${fitted ? 'fitted-grid' : ''}` : ''}`}
        style={grid && ordered.length > 0 ? { gridTemplateColumns: cols.map(v => `minmax(0,${v}fr)`).join(' '),
          ...(fitted ? { gridTemplateRows: rowSizes.map(v => `minmax(200px,${v}fr)`).join(' ') } : {}) } : undefined}>
        {allOrdered.map((s) => {
          const isHidden = hiddenSet.has(s.id);
          const visibleIndex = isHidden ? -1 : ordered.findIndex(v => v.id === s.id);
          const cellVisible = !isHidden && (grid || s.id === selected);
          return <div key={s.id} id={`session-${s.id}`} data-session-id={s.id}
            className={`terminal-cell ${!cellVisible ? 'not-visible' : ''} ${selected === s.id ? 'focused' : ''}`}
            style={!isHidden && fitted && visibleIndex === ordered.length - 1 && ordered.length % columns ? { gridColumn: `span ${columns - visibleIndex % columns}` } : undefined}
           
            onDragOver={e => e.preventDefault()} onDrop={e => dropOn(e, s.id)}>
            {grid && <div className="terminal-cell-heading" draggable={editing !== s.id}
              onDragStart={e => dragStart(e, s)} onDragEnd={() => { dragging.current = ''; }} onDoubleClick={() => zoom(s.id)}
              onContextMenu={e => openMenu(e, s, moves(s.id, visibleIndex))}>
              {editing === s.id ? renameForm(s, 'pane-rename') : <button className="pane-title" onClick={() => select(s.id)} title={`${title(s)}${visibleIndex < 9 ? ` · Ctrl+${visibleIndex + 1}` : ''}`}>
                <ProviderBadge provider={s.agentType} compact /><strong>{title(s)}</strong><RoomDot state={roomState(s, finished.has(s.id))} />
              </button>}
              <div className="pane-actions">
                <button className="icon-button" title={tr`ขยาย ${title(s)}`} aria-label={tr`ขยาย ${title(s)}`} onClick={() => zoom(s.id)}><Maximize2 size={13} /></button>
                <button className="icon-button" aria-haspopup="menu" title={tr`ตัวเลือกของ ${title(s)}`} aria-label={tr`ตัวเลือกของ ${title(s)}`} onClick={e => openMenu(e, s, moves(s.id, visibleIndex))}><MoreHorizontal size={15} /></button>
                <button className="icon-button" title={tr`ปิด ${title(s)} จากหน้าจอ`} aria-label={tr`ปิด ${title(s)} จากหน้าจอ`} onClick={() => hide(s.id)}><X size={14} /></button>
              </div>
            </div>}
            {(s.status === 'exited' || s.status === 'error') && paneView(s) !== 'chat' && <SessionEnded key={`${s.id}-${s.createdAt}`} session={{ ...s, name: title(s) }} onRestart={restart} onClose={close} />}
            <Suspense fallback={null}><TerminalPane key={`${s.id}-${s.createdAt}`} tab={{ id: s.id, sessionId: s.id, authOnly: s.authOnly, name: title(s), type: s.agentType, status: s.status === 'stopping' ? 'exited' : s.status, view: paneView(s) }}
              visible={active && cellVisible} focused={active && cellVisible && s.id === selected} showHeader={false}
              onFocus={() => select(s.id)} onClose={() => close(s.id)} onExit={refresh} registerSender={() => {}} onSwitchView={view => switchView(s.id, view)} /></Suspense>
          </div>;
        })}
      </div>
      {dropping && <div className="room-drop">
        {(grid || !known ? ['right'] as const : ['left', 'right'] as const).map(side => <div key={side} className={`room-drop-zone ${over === side ? 'over' : ''}`}
          onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (over !== side) setOver(side); }} onDragLeave={() => setOver('')}
          onDrop={event => { event.preventDefault(); dragging.current = ''; setTabDrag(''); beside(guest, side); }}>
          <span>{!known ? tr("ห้องนี้อยู่อีกโปรเจกต์ · วางเพื่อสลับไปเปิด") : grid ? tr("วางเพื่อเปิดในหน้าจอนี้") : side === 'left' ? tr("เปิดไว้ด้านซ้าย") : tr("เปิดไว้ด้านขวา")}</span>
        </div>)}
      </div>}
      {fitted && <div className="pane-splitters">{separator('x', cols)}{separator('y', rowSizes)}</div>}
    </div>
  </div>;
}
