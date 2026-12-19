/**
 * The one place WDW hands a phone number to the operating system (D-150 audit F6).
 *
 * Calls (the dial sequence and manual calling) go through `telephony.activeProvider()`. Every OTHER
 * phone action — the property conversation's "Call via iPhone / Mac", the phone links on buyer and
 * realtor cards, profiles and call dialogs — goes through here. Nothing else in the app may build a
 * `tel:` link or assign one to `window.location` (`tests/unit/phone-boundary.test.ts` reads the
 * source tree and fails if anything does).
 *
 * In the practice workspace this boundary never hands anything to the system phone: there is no
 * `tel:` link to follow, and activating a phone control brings up the simulated phone instead.
 * `activeProvider()` alone could not promise that, because a plain anchor or a `location` assignment
 * never asks the provider.
 */

import { isPracticeBuild } from './practiceMode';
import { practicePhone } from './practicePhone';
import { telHref } from './telephony';

/** The `tel:` href for a number — '' in the practice workspace, or when there is nothing to dial. */
export function phoneHref(number: string): string {
  if (isPracticeBuild()) return '';
  return telHref(number);
}

/**
 * Hand a number to the phone now. The real workspace navigates to `tel:` (macOS / iOS take it from
 * there); the practice workspace opens the simulated phone and places no call.
 */
export function handOffToPhone(number: string, displayName = '', open: (href: string) => void = (href) => { window.location.href = href; }): boolean {
  if (number.replace(/\D/g, '').length < 10) return false;
  if (isPracticeBuild()) {
    practicePhone.open(number, displayName);
    return true;
  }
  const href = telHref(number);
  if (!href) return false;
  open(href);
  return true;
}

/**
 * Belt and braces for the practice workspace: a `tel:` link that somehow reaches the page is never
 * followed. Installed once at start-up in a practice build; counts what it stopped so a test can
 * prove nothing tried.
 */
export function installPracticeTelGuard(): void {
  if (!isPracticeBuild() || typeof document === 'undefined') return;
  const w = window as Window & { __wdwBlockedTel?: number; __wdwTelGuard?: boolean };
  if (w.__wdwTelGuard) return;
  w.__wdwTelGuard = true;
  w.__wdwBlockedTel = 0;
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    const href = a?.getAttribute('href') ?? '';
    if (!/^\s*tel:/i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    w.__wdwBlockedTel = (w.__wdwBlockedTel ?? 0) + 1;
    practicePhone.open(href.replace(/^\s*tel:/i, ''), '');
  }, true);
}
