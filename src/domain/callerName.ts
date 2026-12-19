// The name a caller says on the phone — the `{your name}` in "My name is {your name}" (D-154).
//
// It used to be the selected operator's label, and the default operator is literally named
// "Owner": the opening read "My name is Owner". The owner chose (2026-10-03) for the name to come
// from their signed-in account instead. The order:
//
//   1. The signed-in account's spoken name (or display name) — but only while the selected
//      operator is the one that account says it is. When someone else is selected, they are the
//      one on the phone, and the account holder's name would be the wrong person's.
//   2. The selected operator's own name, when it is a real name and not a shipped placeholder.
//   3. Nothing — the token stays on screen as `{your name}` and the drawer says where to set it.
//
// Never guessed from an email address, never hardcoded, and never a placeholder read aloud.

import type { Operator } from './types';

/** What the account holder saved about themselves (Supabase user metadata, see storage/accountProfile). */
export interface AccountName {
  displayName: string;
  /** What they actually say on calls, when different ("Alex" for "Alexander Morgan"). Optional. */
  spokenName: string;
  /** Which operator in this workspace the account holder is. Empty = not linked yet. */
  operatorId: string;
}

/** Operator labels the app ships. Not anybody's name. */
const PLACEHOLDER_NAMES = new Set(['owner', 'spouse', 'operator', 'me', 'caller', 'user', 'admin']);

export function isPlaceholderName(name: string): boolean {
  const n = name.trim().toLowerCase().replace(/\s+\d+$/, '');
  return n === '' || PLACEHOLDER_NAMES.has(n) || n.includes('@');
}

export type CallerNameSource = 'ACCOUNT' | 'OPERATOR' | 'NONE';

export interface CallerName {
  /** The name to read, or '' when there is none worth reading. */
  name: string;
  source: CallerNameSource;
  /** With no name: what to do about it, in a sentence. Empty otherwise. */
  setup: string;
}

export function resolveCallerName(input: {
  operators: readonly Operator[];
  currentOperatorId: string;
  /** Null when no one is signed in (or cloud sync is not configured). */
  account: AccountName | null;
}): CallerName {
  const { operators, currentOperatorId, account } = input;
  const operator = operators.find((o) => o.id === currentOperatorId);
  const accountName = (account?.spokenName.trim() || account?.displayName.trim()) ?? '';
  const accountIsSelected = !!account && account.operatorId !== '' && account.operatorId === currentOperatorId;

  if (accountIsSelected && accountName && !isPlaceholderName(accountName)) {
    return { name: accountName, source: 'ACCOUNT', setup: '' };
  }
  const operatorName = operator?.name.trim() ?? '';
  if (operatorName && !isPlaceholderName(operatorName)) {
    return { name: operatorName, source: 'OPERATOR', setup: '' };
  }

  const label = operatorName || 'this operator';
  let setup: string;
  if (account && account.operatorId && account.operatorId !== currentOperatorId) {
    // Someone else is selected: their name is needed, not the account holder's.
    setup = `The selected operator is "${label}", which is not a name to say on a call. Give them a name under Settings → Operators.`;
  } else if (account) {
    setup = 'Your name is not set, so the script shows {your name}. Add it under Settings → Your name on calls.';
  } else {
    setup = `The selected operator is "${label}", which is not a name to say on a call. Sign in and add your name under Settings → Your name on calls, or name the operator under Settings → Operators.`;
  }
  return { name: '', source: 'NONE', setup };
}
