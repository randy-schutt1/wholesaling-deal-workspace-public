// The script sections a call is pinned to (D-152) — the version it started with, never the
// one published since. Shared by the paths summary, the required-gaps note and End Call.

import type { ScriptSection } from '../../domain/types';
import { useQuery } from '../../app/hooks';
import { repos } from '../../storage/repositories/repos';

export function usePinnedScriptSections(scriptVersionId: string): ScriptSection[] | undefined {
  const { data } = useQuery(async () => {
    if (!scriptVersionId) return [] as ScriptSection[];
    return (await repos.scriptVersions.get(scriptVersionId))?.sections ?? [];
  }, [scriptVersionId], ['scriptVersions']);
  return data;
}
