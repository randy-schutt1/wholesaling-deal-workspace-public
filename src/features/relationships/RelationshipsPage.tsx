/**
 * Relationships — the people side of the workspace (D-092).
 *
 * Agents and sellers are both "someone I have a relationship with about a property", and they
 * were split because one had a record type and the other did not. The entry was called Agents
 * until now precisely because Sellers did not exist; naming it Relationships was a promise the
 * app could not keep. It can now.
 *
 * The two panels are unchanged underneath: Agents is the realtor screen it has always been,
 * Sellers is a projection over contacts and their property roles.
 */

import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import RealtorsPage from '../realtors/RealtorsPage';
import SellersPage from './SellersPage';

const TABS = [['agents', 'Agents'], ['sellers', 'Sellers']] as const;
type RelationshipTab = (typeof TABS)[number][0];

export default function RelationshipsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: RelationshipTab = raw === 'sellers' ? 'sellers' : 'agents';

  const select = (next: RelationshipTab) => {
    const q = new URLSearchParams(params);
    q.set('tab', next);
    setParams(q, { replace: true });
  };

  // Agents brings its own page header and controls; Sellers is rendered inside this one, so
  // the two do not stack two headers on the same screen.
  if (tab === 'agents') {
    return (
      <>
        <div className="content relationships-bar">
          <div className="tabs" role="tablist" aria-label="Relationships">
            {TABS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key}
                className={tab === key ? 'active' : ''} onClick={() => select(key)}>{label}</button>
            ))}
          </div>
        </div>
        <RealtorsPage />
      </>
    );
  }

  return (
    <div className="content">
      <div className="tabs" role="tablist" aria-label="Relationships">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            className={tab === key ? 'active' : ''} onClick={() => select(key)}>{label}</button>
        ))}
      </div>
      <PageHeader
        title="Sellers"
        subtitle="Owners, co-owners and landlords, with every property they are attached to."
      />
      <SellersPage />
    </div>
  );
}
