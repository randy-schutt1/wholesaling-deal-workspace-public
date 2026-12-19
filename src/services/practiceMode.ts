// Practice workspace (owner request 2026-10-03): the same app, built with VITE_WDW_PRACTICE=1 and served on
// its own port, so Calls can be tried end to end without ringing anyone and without touching real data.
//
// A practice build is a different ORIGIN (its own empty IndexedDB) and is built with blank Supabase and
// Maps variables, so it has no cloud sync and makes no outbound requests. This flag only switches what the
// practice build itself does: the phone never rings, and made-up leads can be loaded.

/** True only in a build made with VITE_WDW_PRACTICE=1 (`./practice.sh`). Never true in the real workspace. */
export function isPracticeBuild(): boolean {
  return (import.meta.env.VITE_WDW_PRACTICE as string | undefined) === '1';
}
