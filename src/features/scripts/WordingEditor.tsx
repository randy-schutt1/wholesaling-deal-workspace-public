// "Edit wording" — the one script change an operator actually makes, on its own screen.
//
// The full script builder can already do this, and that is the problem: changing one line
// means creating a draft, finding it among the type dropdowns, option lists, field bindings
// and branch conditions, saving, closing, finding the draft row again, and publishing. Nine
// steps of machinery for a sentence. So wording changes were being sent to a developer
// instead of being made.
//
// This screen shows the script as what it is when you use it — a list of things you say and
// things you ask — with a text box on each one and nothing else. Structure is deliberately
// not editable here; the builder still owns that.
//
// Immutability is unchanged underneath: saving publishes a NEW version and archives the
// current one, so a call already in progress keeps the script it started with.

import { useMemo, useState } from 'react';
import type { ScriptDefinition, ScriptSection, ScriptVersion } from '../../domain/types';
import { loadShippedFramework, applyWording, publishWordingEdit } from '../../services/scriptService';
import { RETIRED_SCRIPT_ITEM_IDS } from '../../seed/agentCallFramework';
import { Modal } from '../../components/ui';
import { pathLabel } from '../../domain/conversationPaths';

/** Lines the drawer suppresses. Editing text nobody will ever see is a trap, not a feature. */
function visibleSections(sections: ScriptSection[]): ScriptSection[] {
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !RETIRED_SCRIPT_ITEM_IDS.has(i.id)) }))
    .filter((s) => s.items.length > 0);
}

export default function WordingEditor({
  definition, version, operatorId, duringLiveCall, onClose, onPublished,
}: {
  definition: ScriptDefinition;
  /** The published version being reworded. */
  version: ScriptVersion;
  operatorId: string;
  /** Opened from the drawer with a call running — say what that means before they publish. */
  duringLiveCall?: boolean;
  onClose: () => void;
  onPublished: (v: ScriptVersion) => void;
}) {
  const sections = useMemo(() => visibleSections(version.sections), [version.sections]);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState('');

  const promptOf = (id: string, current: string) => prompts[id] ?? current;
  const titleOf = (id: string, current: string) => titles[id] ?? current;

  const changed = useMemo(() => {
    let n = 0;
    for (const section of sections) {
      if (titles[section.id] !== undefined && titles[section.id]!.trim() !== section.title) n++;
      for (const item of section.items) {
        if (prompts[item.id] !== undefined && prompts[item.id]!.trim() !== item.prompt) n++;
      }
    }
    return n;
  }, [sections, prompts, titles]);

  /** Put the wording this app ships back in the boxes. Nothing is published until Save. */
  const restoreShipped = async () => {
    setError('');
    setRestored('');
    try {
      const shipped = await loadShippedFramework(definition.audience);
      if (!shipped) { setError('This app does not ship wording for this script, so there is nothing to restore.'); return; }
      const byId = new Map<string, string>();
      const titleById = new Map<string, string>();
      for (const s of shipped) {
        titleById.set(s.id, s.title);
        for (const i of s.items) byId.set(i.id, i.prompt);
      }
      const nextPrompts: Record<string, string> = {};
      const nextTitles: Record<string, string> = {};
      let matched = 0;
      let unmatched = 0;
      for (const section of sections) {
        const t = titleById.get(section.id);
        if (t !== undefined) nextTitles[section.id] = t;
        for (const item of section.items) {
          const p = byId.get(item.id);
          if (p === undefined) { unmatched++; continue; }
          nextPrompts[item.id] = p;
          if (p !== item.prompt) matched++;
        }
      }
      setPrompts(nextPrompts);
      setTitles(nextTitles);
      setRestored(
        matched === 0
          ? 'The shipped wording is already what is published — nothing changed.'
          : `Loaded the shipped wording: ${matched} line${matched === 1 ? ' differs' : 's differ'} from what is published`
            + (unmatched > 0
              ? `, and ${unmatched} line${unmatched === 1 ? ' of your own was' : 's of your own were'} left as they are`
              : '')
            + '. Nothing is saved until you publish.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      // Applied to the FULL section list, not the filtered one, so a retired line hidden
      // from this screen still travels into the new version rather than being dropped.
      const next = applyWording(version.sections, prompts, titles);
      const published = await publishWordingEdit({
        definitionId: definition.id, sections: next, operatorId,
      });
      onPublished(published);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Edit wording — ${definition.name}`} onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>
        Change what the script <strong>says</strong>. Question types, dropdown options and
        the rules about which questions appear are left exactly as they are — the full script
        editor still owns those.
      </p>
      <p className="small muted">
        Saving publishes a new version and archives the current one, so a call already in
        progress keeps the script it started with, and the old wording stays on the record of
        every call that used it.
      </p>

      {duringLiveCall && (
        <div className="notice warn">
          A call is running. It stays on the version it started with, so the drawer behind this
          will not change wording mid-conversation — your edit is published for the next call.
        </div>
      )}

      {error && <div className="notice error" role="alert">{error}</div>}
      {restored && <div className="notice info" role="status">{restored}</div>}

      {sections.map((section) => (
        <div className="card tight" key={section.id}>
          <input
            className="wording-section-title"
            aria-label={`Section title: ${section.title}`}
            value={titleOf(section.id, section.title)}
            onChange={(e) => setTitles((p) => ({ ...p, [section.id]: e.target.value }))}
          />
          {/* Which path a section is read on is structure, so it is shown, not edited, here. */}
          {section.path && <span className="badge neutral small">{pathLabel(section.path)} path only</span>}
          {section.items.map((item) => (
            <label className="wording-row" key={item.id}>
              <span className="wording-kind">
                {item.type === 'INFORMATION_ONLY' ? 'You say' : 'You ask'}
                {/* Rewording a proposed line and publishing makes it yours; the mark goes. */}
                {item.wordingStatus === 'PROPOSED' && <><br /><span className="wording-proposed">proposed</span></>}
              </span>
              <textarea
                className="wording-input"
                rows={Math.max(2, Math.ceil(promptOf(item.id, item.prompt).length / 68))}
                value={promptOf(item.id, item.prompt)}
                onChange={(e) => setPrompts((p) => ({ ...p, [item.id]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      ))}

      <div className="row between wording-actions">
        <button className="btn small" onClick={() => void restoreShipped()} disabled={busy}>
          Restore the wording this app ships
        </button>
        <div className="row">
          <span className="small muted">
            {changed === 0 ? 'No changes yet' : `${changed} line${changed === 1 ? '' : 's'} changed`}
          </span>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={() => void save()} disabled={busy || changed === 0}>
            {busy ? 'Publishing…' : 'Save and publish'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
