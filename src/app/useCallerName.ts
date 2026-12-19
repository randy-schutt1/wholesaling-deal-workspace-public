// The caller's name for a script's `{your name}`, from the signed-in account or the selected
// operator (D-154). See `domain/callerName` for the order and `storage/accountProfile` for where
// the account name lives.

import { useEffect, useMemo, useState } from 'react';
import type { AppConfiguration } from '../domain/types';
import { resolveCallerName, type CallerName } from '../domain/callerName';
import { subscribeAccountProfile, type AccountProfile } from '../storage/accountProfile';

/** The signed-in account's profile: undefined while it is being read, null when nobody is signed in. */
export function useAccountProfile(): AccountProfile | null | undefined {
  const [profile, setProfile] = useState<AccountProfile | null | undefined>(undefined);
  useEffect(() => subscribeAccountProfile(setProfile), []);
  return profile;
}

export function useCallerName(cfg: AppConfiguration | undefined): CallerName {
  const account = useAccountProfile();
  return useMemo(() => resolveCallerName({
    operators: cfg?.operators ?? [],
    currentOperatorId: cfg?.currentOperatorId ?? '',
    account: account ?? null,
  }), [cfg?.operators, cfg?.currentOperatorId, account]);
}
