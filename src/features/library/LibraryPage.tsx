/**
 * Library — the operator's reference shelf (D-078).
 *
 * Scripts, Templates and Resources were three top-level destinations answering one question:
 * "what do I say, what do I send, what do I look up." None of them is daily work — they are
 * consulted while doing something else, and edited occasionally — so three of the eleven
 * navigation slots were held by material that is rarely the reason anyone opens the app.
 *
 * They are one destination with three tabs now. The pages themselves are untouched: each still
 * owns its heading, its editors and its versioning, and each still works at its old URL, which
 * redirects here. Only the way in changed.
 */

import { useSearchParams } from 'react-router-dom';
import ScriptsPage from '../scripts/ScriptsPage';
import TemplatesPage from '../communications/TemplatesPage';
import ResourcesPage from '../resources/ResourcesPage';

const TABS = [
  ['scripts', 'Scripts'],
  ['templates', 'Templates'],
  ['resources', 'Resources'],
] as const;

export type LibraryTab = (typeof TABS)[number][0];

export function isLibraryTab(value: string | null): value is LibraryTab {
  return TABS.some(([key]) => key === value);
}

export default function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: LibraryTab = isLibraryTab(raw) ? raw : 'scripts';

  const select = (next: LibraryTab) => {
    const q = new URLSearchParams(params);
    q.set('tab', next);
    // Replace, not push: flipping between shelves is not a step worth walking back through.
    setParams(q, { replace: true });
  };

  return (
    <>
      <div className="content library-bar">
        <div className="tabs" role="tablist" aria-label="Library">
          {TABS.map(([key, label]) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key}
              className={tab === key ? 'active' : ''} onClick={() => select(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'templates' && <TemplatesPage />}
      {tab === 'resources' && <ResourcesPage />}
      {tab === 'scripts' && <ScriptsPage />}
    </>
  );
}
