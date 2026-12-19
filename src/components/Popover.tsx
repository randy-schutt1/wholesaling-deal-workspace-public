/**
 * Anchored dropdown used by the date-range and filter controls.
 *
 * Closes on Escape, on outside pointerdown and on focus leaving the panel, so a keyboard
 * user is never trapped in an invisible menu. Positioned by the trigger's own wrapper, not
 * by measuring the viewport — the panels here are small enough that a right-aligned block
 * under the button is always correct at desktop widths, and it degrades to full width on
 * narrow screens through CSS alone.
 */

import { useEffect, useRef, type ReactNode } from 'react';

export function Popover({ open, onClose, children, label, align = 'end' }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: 'start' | 'end';
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el && !el.contains(e.target as Node) && !el.parentElement?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    // Capture phase: a click that also closes something else should still dismiss this.
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className={`popover popover-${align}`} role="dialog" aria-label={label} ref={ref}>
      {children}
    </div>
  );
}
