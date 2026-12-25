import { useEffect, useRef, type RefObject } from 'react';

const CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]';

/** What a dialog owes the keyboard: focus moves in and stays in, Escape closes it, and focus goes back after. */
export function useModalFocus<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const panel = useRef<T>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const element = panel.current, previous = document.activeElement;
    if (!element) return;
    const controls = () => [...element.querySelectorAll<HTMLElement>(CONTROLS)].filter(item => item.getClientRects().length > 0);
    if (!element.contains(document.activeElement)) (controls()[0] || element).focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); return; }
      if (event.key !== 'Tab') return;
      const items = controls(), first = items[0], last = items[items.length - 1];
      const outside = !element.contains(document.activeElement);
      if (event.shiftKey ? outside || document.activeElement === first : outside || document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    // Before the app's own shortcuts: Escape belongs to the dialog on top.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return panel;
}
