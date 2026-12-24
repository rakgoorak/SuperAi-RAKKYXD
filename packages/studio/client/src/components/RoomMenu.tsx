import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

export interface RoomAction { label: string; icon: LucideIcon; run: () => void; disabled?: boolean; danger?: boolean; keys?: string; note?: string; /** Starts a new group. */ line?: boolean }

/** The one menu for a room, opened by right-click or its "…" button in the side bar, a tab or a pane. */
export function RoomMenu({ x, y, label, actions, onClose }: { x: number; y: number; label: string; actions: RoomAction[]; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const box = menu.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(x, innerWidth - box.width - 8)), top: Math.max(8, Math.min(y, innerHeight - box.height - 8)) });
    const back = document.activeElement as HTMLElement | null;
    menu.current!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    // Give the focus back only when nothing the menu started has taken it (a rename box, a dialog).
    return () => { if (!document.activeElement || document.activeElement === document.body) back?.focus({ preventScroll: true }); };
  }, [x, y]);
  useEffect(() => {
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('blur', onClose); window.removeEventListener('resize', onClose); };
  }, [onClose]);
  const keys = (event: React.KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const now = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? (now + 1) % items.length : event.key === 'ArrowUp' ? (now - 1 + items.length) % items.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); items[next]?.focus(); }
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); onClose(); }
  };
  return createPortal(
    <div ref={menu} className="room-menu" role="menu" aria-label={label} style={at} onKeyDown={keys} onContextMenu={event => event.preventDefault()}>
      {actions.map((action, index) => <button key={action.label} type="button" role="menuitem" disabled={action.disabled}
        className={`${action.danger ? 'danger' : ''} ${action.line && index ? 'line' : ''}`} onClick={() => { onClose(); action.run(); }}>
        <action.icon size={15} /><span>{action.label}{action.note && <small>{action.note}</small>}</span>{action.keys && <kbd>{action.keys}</kbd>}
      </button>)}
    </div>, document.body);
}
