/**
 * Sellers — one person, every property they are attached to (D-092).
 *
 * The audit asked for a seller relationship view "over existing contacts/roles; no new seller
 * database initially", and that constraint is the design: this reads contacts and their
 * property roles and shapes them, so there is no second record of a seller to drift from the
 * first. Editing still happens on the property, where the role lives.
 */

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '../../app/hooks';
import { STAGE_LABELS } from '../../domain/stages';
import { CONTACT_ROLE_LABELS } from '../../domain/propertyList';
import { matchesSellerSearch } from '../../domain/sellerList';
import { loadSellerRows } from '../../services/sellerListService';

export default function SellersPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const { data: rows, loading, error } = useQuery(
    loadSellerRows, [], ['contacts', 'propertyContactRoles', 'properties'],
  );

  const shown = useMemo(
    () => (rows ?? []).filter((r) => matchesSellerSearch(r, search)),
    [rows, search],
  );

  return (
    <>
      {error && <div className="notice error" role="alert">Could not load sellers: {error}</div>}

      <div className="row" style={{ marginBottom: 12 }}>
        <input
          className="pp-search" aria-label="Search sellers" placeholder="Search name, company, phone, or an address…"
          value={search} onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading && !rows ? (
        <p className="muted small">Reading contacts and their property roles…</p>
      ) : shown.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>
            <strong>{(rows ?? []).length === 0 ? 'No sellers yet.' : 'Nothing matches that search.'}</strong>
          </p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            {(rows ?? []).length === 0
              ? 'A contact appears here once they hold an owner, co-owner or landlord role on a property. Add one from a property’s Contacts panel.'
              : 'Search covers names, companies, phone, email and the addresses they are attached to.'}
          </p>
        </div>
      ) : (
        <div className="seller-list">
          {shown.map((row) => (
            <section key={row.contactId} className="card seller-row">
              <div className="row between" style={{ alignItems: 'flex-start' }}>
                <div>
                  <strong className="seller-name">{row.name}</strong>
                  {row.company && <span className="seller-company"> · {row.company}</span>}
                  <div className="small muted">
                    {[row.phone, row.email].filter(Boolean).join(' · ') || 'No phone or email on file'}
                  </div>
                </div>
                <div className="seller-flags">
                  {row.doNotContact && <span className="seller-flag dnc">Do not contact</span>}
                  {/* An LLC needs its officer and an estate its representative — who may sign
                      is not the same question as who to call. */}
                  {row.ownershipType && <span className="seller-flag">{row.ownershipType}</span>}
                  <span className="seller-flag count">
                    {row.properties.length} propert{row.properties.length === 1 ? 'y' : 'ies'}
                  </span>
                </div>
              </div>

              <ul className="seller-properties">
                {row.properties.map((p) => (
                  <li key={p.propertyId}>
                    <button type="button" className="pp-link"
                      onClick={() => navigate(`/properties/${p.propertyId}`)}>
                      {p.address}
                    </button>
                    <span className="small muted">
                      {' '}· {CONTACT_ROLE_LABELS[p.role]} · {STAGE_LABELS[p.stage] ?? p.stage}
                      {p.archived && ' · archived'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
