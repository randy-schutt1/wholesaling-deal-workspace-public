/**
 * The agents connected to this property.
 *
 * The other half of the many-to-many relationship the Realtors screen shows: a property can
 * have a listing agent, the agent who referred it, and the agent who supplied the comps, all
 * at once. Each row names *why* the agent is here, because that is what decides which of them
 * to call.
 *
 * These are references to canonical `Realtor` records, not copies. The name and phone shown
 * here are whatever the Realtors screen last saved — there is no second copy on the property
 * to go stale, which is the whole point of the relationship table.
 */

import { useQuery } from '../../../app/hooks';
import { useNavigate } from 'react-router-dom';
import { RELATIONSHIP_TYPE_LABELS, realtorDisplayName } from '../../../domain/realtor';
import { realtorsForProperty } from '../../../services/realtorService';
import { RealtorAvatar, StatusBadge } from '../../realtors/components/realtorBits';
import { PhoneLink } from '../../../components/PhoneLink';

export default function PropertyRealtorsCard({ propertyId }: { propertyId: string }) {
  const navigate = useNavigate();
  const { data: entries } = useQuery(
    () => realtorsForProperty(propertyId),
    [propertyId],
    ['realtorPropertyRelationships', 'realtors'],
  );

  const list = entries ?? [];

  return (
    <section className="card rl-property-card">
      <div className="row between card-head">
        <h2>Realtors</h2>
        <button type="button" className="link-btn" onClick={() => navigate('/realtors')}>
          Open Realtors
        </button>
      </div>

      {list.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No agent linked to this property. Link one from a realtor's profile on the Realtors
          screen — that is what makes calls, emails and comps about this address show up in
          their history.
        </p>
      ) : (
        <div>
          {list.map(({ relationship, realtor }) => (
            <div className="rl-property-row" key={relationship.id}>
              <RealtorAvatar name={realtorDisplayName(realtor)} avatarUrl={realtor.avatarUrl} />
              <span className="rl-property-row-text">
                <button
                  type="button" className="rl-property-row-name"
                  onClick={() => navigate(`/realtors?realtor=${encodeURIComponent(realtor.id)}`)}
                  title="Open this realtor's profile"
                >
                  {realtorDisplayName(realtor)}
                </button>
                <span className="rl-property-row-sub">
                  {RELATIONSHIP_TYPE_LABELS[relationship.relationshipType]}
                  {relationship.isPrimary ? ' · Primary' : ''}
                  {realtor.brokerageName ? ` · ${realtor.brokerageName}` : ''}
                </span>
              </span>
              <StatusBadge status={realtor.status} />
              {/* A real phone link, not display text — on a phone this dials, and on a desktop
                  it hands off to whatever the operator uses for calls (practice: the simulated phone). */}
              {(realtor.mobilePhone || realtor.phone) && realtor.status !== 'DO_NOT_CONTACT' && (
                <PhoneLink className="btn small" number={realtor.mobilePhone || realtor.phone}
                  displayName={realtorDisplayName(realtor)} title={realtor.mobilePhone || realtor.phone}>
                  ☎
                </PhoneLink>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
