// The signed-in account's own name, for the script's `{your name}` (owner, 2026-10-03, D-154).
//
// Kept in the account itself — Supabase Auth user metadata — rather than in the workspace: it is
// who the person is, so it follows them to any browser they sign in on and leaves with them when
// they sign out. Nothing is fetched to read it: the session supabase-js already holds carries the
// metadata, so reading costs no egress (D-145) and works offline. Saving is one `updateUser` call,
// made only when the person presses Save.
//
// Reading and writing only. `domain/callerName` decides what the script says.

import type { User } from '@supabase/supabase-js';
import type { AccountName } from '../domain/callerName';
import { cloudClient } from './cloudSnapshot';

export interface AccountProfile extends AccountName {
  userId: string;
  email: string;
}

function fromUser(user: User): AccountProfile {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const str = (key: string) => (typeof meta[key] === 'string' ? (meta[key] as string).trim() : '');
  return {
    userId: user.id,
    email: user.email ?? '',
    displayName: str('display_name'),
    spokenName: str('spoken_name'),
    operatorId: str('wdw_operator_id'),
  };
}

/** Null when cloud sync is not configured or nobody is signed in. */
export async function readAccountProfile(): Promise<AccountProfile | null> {
  const sb = cloudClient();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session ? fromUser(data.session.user) : null;
}

const listeners = new Set<(profile: AccountProfile | null) => void>();
let watching = false;

function notify(profile: AccountProfile | null): void {
  for (const listener of listeners) listener(profile);
}

/** Save the signed-in person's name. Throws when nobody is signed in or the save is refused. */
export async function saveAccountProfile(input: AccountName): Promise<AccountProfile> {
  const sb = cloudClient();
  if (!sb) throw new Error('Cloud sync is not configured, so there is no account to save a name on.');
  const { data: current } = await sb.auth.getSession();
  if (!current.session) throw new Error('Sign in first — the name is saved on your account.');
  const { data, error } = await sb.auth.updateUser({
    data: {
      display_name: input.displayName.trim(),
      spoken_name: input.spokenName.trim(),
      wdw_operator_id: input.operatorId,
    },
  });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('The account did not confirm the change. Try again.');
  const profile = fromUser(data.user);
  notify(profile);
  return profile;
}

/**
 * Calls back with the current profile now and again whenever the session changes — sign in, sign
 * out, a different account, a saved name. One auth listener is shared by every subscriber; the
 * callback does no Supabase work of its own (supabase-js warns that doing so can deadlock).
 */
export function subscribeAccountProfile(callback: (profile: AccountProfile | null) => void): () => void {
  listeners.add(callback);
  if (!watching) {
    const sb = cloudClient();
    if (sb) {
      watching = true;
      sb.auth.onAuthStateChange((_event, session) => notify(session ? fromUser(session.user) : null));
    }
  }
  void readAccountProfile().then((profile) => { if (listeners.has(callback)) callback(profile); });
  return () => { listeners.delete(callback); };
}
