// A phone number the operator can tap to call (D-150 audit F6). A real `tel:` link in the real
// workspace; in the practice workspace a button that brings up the simulated phone — never a link the
// operating system could follow. Every phone link outside Calls renders through this.

import type { ReactNode } from 'react';
import { isPracticeBuild } from '../services/practiceMode';
import { handOffToPhone, phoneHref } from '../services/phoneHandoff';

export function PhoneLink({ number, displayName = '', className, title, onClick, children }: {
  number: string;
  displayName?: string;
  className?: string;
  title?: string;
  /** Also called when the link is used — e.g. to log the interaction. */
  onClick?: () => void;
  children: ReactNode;
}) {
  if (isPracticeBuild()) {
    return (
      <button type="button" className={className ?? 'link-btn'} title={title ?? `Practice call to ${number} — nothing is dialled`}
        data-practice-phone=""
        onClick={() => { handOffToPhone(number, displayName); onClick?.(); }}>
        {children}
      </button>
    );
  }
  const href = phoneHref(number);
  if (!href) return <span className={className} title={title}>{children}</span>;
  return <a className={className} href={href} title={title} onClick={onClick}>{children}</a>;
}
