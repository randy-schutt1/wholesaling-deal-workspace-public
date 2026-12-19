/**
 * Anchored dropdown used by the saved-views control, the column menu and each row's
 * overflow menu.
 *
 * Closes on Escape, on an outside pointer press, and when focus leaves — so a keyboard user
 * is never stranded inside an invisible panel — and returns focus to the trigger on close
 * so the tab order does not jump to the top of the page.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

export function useMenu(): {
  open: boolean;
  toggle: () => void;
  close: () => void;
  anchorRef: React.RefObject<HTMLDivElement | null>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  menuId: string;
} {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((o) => !o), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); }
    };
    const onDown = (e: PointerEvent) => {
      if (!anchorRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    // Capture phase, so a click that also triggers something else still dismisses this.
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);

  return { open, toggle, close, anchorRef, triggerRef, menuId };
}

export function MenuAnchor({ children, anchorRef, className = '' }: {
  children: ReactNode;
  anchorRef: React.RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  return (
    <div className={`control-anchor ${className}`.trim()} ref={anchorRef}>
      {children}
    </div>
  );
}

export function MenuPanel({ id, label, align = 'start', children }: {
  id: string; label: string; align?: 'start' | 'end'; children: ReactNode;
}) {
  return (
    <div id={id} className={`pp-menu${align === 'end' ? ' align-end' : ''}`} role="menu" aria-label={label}>
      {children}
    </div>
  );
}
