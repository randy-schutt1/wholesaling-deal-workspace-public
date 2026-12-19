/**
 * How a call is placed (D-127, D-150) — the seam a telephony provider plugs into.
 *
 * The Calls page never builds a `tel:` link itself; it asks the active provider to dial. Today
 * there is one provider, the system hand-off (`tel:`), which rings through the owner's iPhone —
 * directly, or from the Mac via Continuity. It CANNOT see the call: no browser exposes telephony
 * state to a page. So its capabilities say so, and the dial sequence (`services/dialSequence`)
 * runs it in ASSISTED mode: the operator says when the call ended, a wrap-up timer runs, and the
 * next call is placed by the operator pressing Call. Never automatically.
 *
 * A real provider (a browser voice SDK with a server behind it) implements `TelephonyProvider`
 * with `observesCallState: true` and `autoDial: true`, reports correlated lifecycle events, and
 * only then may the sequence dial the next lead by itself — one line, one call at a time, with a
 * person present. No such provider is configured in this build: it needs an account, server-held
 * credentials and owner-scoped endpoints (see docs/calls-audit-2026-10-03/PROVIDER_PROPOSAL.md).
 *
 * Deliberately absent, and not to be added here: predictive or parallel dialling, robocalls,
 * pre-recorded messages, and any call placed while nobody is at the screen.
 */

import { isPracticeBuild } from './practiceMode';
import { practicePhone } from './practicePhone';

export interface DialResult {
  /** True once the call was handed to something that will actually ring the number. */
  handedOff: boolean;
  /** A provider's call id, for correlating its events. Absent for `tel:`. */
  providerCallId?: string;
  /** Why it was not handed off, in a sentence for the operator. */
  error?: string;
}

/** Back-compatible single-method dialer (D-127). New code uses `TelephonyProvider`. */
export interface Dialer {
  id: string;
  label: string;
  /**
   * Whether the dialer can see the call itself (answered, ended, duration). The system hand-off
   * cannot — no browser exposes telephony state — so the page infers the end of a call from the
   * operator returning to the window instead (`useReturnFromDialer`).
   */
  observesCallState: boolean;
  dial(number: string): Promise<DialResult>;
}

export interface TelephonyCapabilities {
  /** The provider reports the call's own lifecycle (ringing, connected, ended). */
  observesCallState: boolean;
  /** WDW can end the call from the screen. */
  canHangUp: boolean;
  /**
   * The sequence may place the NEXT call by itself after wrap-up. Requires observed call state,
   * correlated terminal events and a server-side ownership lease. Never true for `tel:`.
   */
  autoDial: boolean;
  /** Why auto-dial is off, for the screen. '' when it is on. */
  autoDialBlockedReason: string;
}

/** What a provider says happened to one of its calls. */
export type TelephonyEventKind =
  | 'RINGING' | 'CONNECTED' | 'RECONNECTING' | 'RECONNECTED' | 'ENDED'
  /** Not about one call: the provider itself. Each suspends the sequence. */
  | 'CONNECTION_LOST' | 'AUTH_EXPIRED' | 'MIC_FAILED' | 'ERROR';

/** How a call ended, by the provider's account. Not a business outcome — the operator decides that. */
export type TerminalKind = 'COMPLETED' | 'NO_ANSWER' | 'BUSY' | 'FAILED' | 'CANCELED';

export interface TelephonyEvent {
  /** Unique per event, so a duplicate delivery is recognised and ignored. */
  eventId: string;
  /** The call it is about; '' for provider-level events. */
  providerCallId: string;
  kind: TelephonyEventKind;
  /** Set when `kind === 'ENDED'`. */
  terminal?: TerminalKind;
  at: string;
  /** Monotonic per call when the provider numbers its events — a lower number arriving late is stale. */
  sequence?: number;
}

export interface DialRequest {
  number: string;
  /** The WDW attempt (CallSession id) this call is for — what the provider's call is bound to. */
  attemptId: string;
  /** Who is being called, for a phone screen that shows it (the practice phone). Optional. */
  displayName?: string;
}

export type ProviderCallState = 'dialing' | 'ringing' | 'connected' | 'reconnecting' | 'ended' | 'unknown';

export interface TelephonyProvider {
  id: string;
  label: string;
  capabilities: TelephonyCapabilities;
  dial(request: DialRequest): Promise<DialResult>;
  /** End a live call. Only when `capabilities.canHangUp`. */
  hangUp?(providerCallId: string): Promise<void>;
  /** Lifecycle events. Returns the unsubscribe. A provider that observes nothing never calls back. */
  subscribe(listener: (event: TelephonyEvent) => void): () => void;
  /** Ask the provider what a call is doing now — used on Resume and after a reconnect. */
  reconcile?(providerCallId: string): Promise<{ state: ProviderCallState; terminal?: TerminalKind }>;
  /** Release listeners, devices and tokens. */
  dispose(): void;
}

/** Digits and a leading +, which is all a `tel:` URI should carry. '' when there is nothing to dial. */
export function telHref(number: string): string {
  const cleaned = number.replace(/[^\d+]/g, '');
  return cleaned.replace(/\D/g, '').length >= 10 ? `tel:${cleaned}` : '';
}

/**
 * The system dialer: iPhone, Android, or a Mac placing the call through Calls on Other Devices.
 * `open` is injectable so a test can see the hand-off without leaving the page.
 */
export function systemDialer(open: (href: string) => void = (href) => { window.location.href = href; }): Dialer {
  return {
    id: 'system-tel',
    label: 'Phone (system dialer)',
    observesCallState: false,
    async dial(number) {
      const href = telHref(number);
      if (!href) return { handedOff: false, error: 'That number cannot be dialled. Check it on the property.' };
      open(href);
      return { handedOff: true };
    },
  };
}

export const SYSTEM_TEL_BLOCKED_REASON =
  'Your phone rings through the Mac (or you dial it yourself), and neither tells WDW when a call ends. '
  + 'So WDW times your notes and shows the next lead — you press Call. Automatic next-call dialing needs a calling '
  + 'provider connected to WDW, which is not set up.';

/** The system phone as a provider: hands off, observes nothing, never auto-dials. */
export function systemTelProvider(open?: (href: string) => void): TelephonyProvider {
  const dialer = systemDialer(open);
  return {
    id: dialer.id,
    label: dialer.label,
    capabilities: {
      observesCallState: false, canHangUp: false, autoDial: false,
      autoDialBlockedReason: SYSTEM_TEL_BLOCKED_REASON,
    },
    dial: ({ number }) => dialer.dial(number),
    subscribe: () => () => {},
    dispose: () => {},
  };
}

/**
 * The practice phone (practice workspace only): pressing Call places NO call — no `tel:` link, nothing
 * handed to the iPhone or the Mac. Instead a simulated phone screen comes up (`services/practicePhone`):
 * the "Call … using iPhone" prompt, ringing, the call window, End. Back in WDW it behaves exactly like the
 * system phone (assisted: "Call ended", wrap-up, you press Call for the next lead).
 * Never the active provider in the real workspace.
 */
export function practicePhoneProvider(): TelephonyProvider {
  return {
    id: 'practice',
    label: 'Practice phone (no call is placed)',
    capabilities: {
      observesCallState: false, canHangUp: false, autoDial: false,
      autoDialBlockedReason: 'Practice workspace: the Call button never rings anything. It works like your real phone — '
        + 'press “Call ended”, finish your notes, then press Call for the next lead.',
    },
    async dial({ number, displayName }) {
      if (number.replace(/\D/g, '').length < 10) return { handedOff: false, error: 'That number cannot be dialled.' };
      // The simulated phone comes up the way the real one does — prompt, ringing, call window.
      practicePhone.open(number, displayName ?? '');
      return { handedOff: true };
    },
    subscribe: () => () => {},
    dispose: () => {},
  };
}

let activeProviderInstance: TelephonyProvider | null = null;

/** The provider calls go through. The system phone (practice phone in a practice build) unless replaced. */
export function activeProvider(): TelephonyProvider {
  if (!activeProviderInstance) activeProviderInstance = isPracticeBuild() ? practicePhoneProvider() : systemTelProvider();
  return activeProviderInstance;
}

/** Replace the provider — a provider integration, or a test. The previous one is disposed. */
export function setActiveProvider(provider: TelephonyProvider | null): void {
  if (activeProviderInstance && activeProviderInstance !== provider) activeProviderInstance.dispose();
  activeProviderInstance = provider;
}

/** Back-compatible view of the active provider as a single-method dialer. */
export function activeDialer(): Dialer {
  const p = activeProvider();
  return {
    id: p.id, label: p.label, observesCallState: p.capabilities.observesCallState,
    dial: (number) => p.dial({ number, attemptId: '' }),
  };
}

/** Back-compatible: wrap a bare Dialer as a provider that observes nothing. */
export function setActiveDialer(dialer: Dialer | null): void {
  if (!dialer) { setActiveProvider(null); return; }
  setActiveProvider({
    id: dialer.id, label: dialer.label,
    capabilities: {
      observesCallState: false, canHangUp: false, autoDial: false,
      autoDialBlockedReason: SYSTEM_TEL_BLOCKED_REASON,
    },
    dial: ({ number }) => dialer.dial(number),
    subscribe: () => () => {},
    dispose: () => {},
  });
}
