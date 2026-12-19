/**
 * Add / Edit Buyer — one form, two entry points.
 *
 * Add and Edit are the same drawer because they capture the same record; splitting them would
 * guarantee a field that exists in one and not the other. Only the title, the primary button
 * and whether the fields start populated differ.
 *
 * Nothing but a name is required. Buyer records fill in gradually — a name and a market from
 * a REIA meeting, the price band after the first call, the criteria after the first deal they
 * pass on — and a form that demands the whole buy box up front gets abandoned, which means the
 * buyer never gets recorded at all.
 *
 * Every criterion defaults to Unknown and stays there until someone answers it. A form that
 * defaulted them to "No" would manufacture facts about a buyer nobody has spoken to — and
 * those facts would then be used by the matching engine to hide deals from them.
 */

import { useMemo, useState } from 'react';
import type {
  Buyer, BuyerContact, BuyerDealPreference, BuyerStatus, BuyerStrategy, BuyerType,
  BuyingCapacity, ContactMethod, CriteriaAnswer, ProofOfFundsStatus, PropertyType,
  PurchaseMethod, RehabTolerance,
} from '../../domain/types';
import {
  BUYER_DEAL_PREFERENCES, BUYER_DEAL_PREFERENCE_LABELS, BUYER_LEAD_SOURCES, BUYER_STATUSES,
  BUYER_STATUS_LABELS, BUYER_STRATEGIES, BUYER_STRATEGY_LABELS, BUYER_TYPES, BUYER_TYPE_LABELS,
  BUYING_CAPACITIES, BUYING_CAPACITY_LABELS, CRITERIA_ANSWER_LABELS, CRITERIA_DEFS,
  PROOF_OF_FUNDS_LABELS, PROOF_OF_FUNDS_STATUSES, PURCHASE_METHODS, PURCHASE_METHOD_LABELS,
  REHAB_TOLERANCES, REHAB_TOLERANCE_LABELS, propertyTypeShortLabel,
} from '../../domain/buyer';
import { CONTACT_METHODS, CONTACT_METHOD_LABELS } from '../../domain/realtor';
import { PROPERTY_TYPES } from '../../domain/propertyList';
import { newBuyer, newBuyerContact } from '../../domain/factories';
import { parseCurrencyToCents } from '../../domain/money';
import { localDateOnly } from '../../utils/util';
import {
  createBuyerWithContact, resolveBuyerOrganization, saveBuyer, saveBuyerContact,
} from '../../services/buyerService';

/** Comma/newline separated free text ⇄ a string array, trimmed and de-duplicated. */
function parseList(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
}

function toInt(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, '').trim();
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function money(cents: number | null): string {
  return cents === null ? '' : String(cents / 100);
}

function ChipGroup<T extends string>({ legend, options, labels, selected, onToggle }: {
  legend: string;
  options: readonly T[];
  labels: Record<T, string>;
  selected: T[];
  onToggle: (value: T) => void;
}) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="rl-span-2">
      <legend style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', padding: 0, marginBottom: 6 }}>
        {legend}
      </legend>
      <div className="rl-chips">
        {options.map((o) => (
          <label key={o} className={`rl-chip${selected.includes(o) ? ' on' : ''}`}>
            <input type="checkbox" checked={selected.includes(o)} onChange={() => onToggle(o)} />
            {labels[o]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A criterion row: as many buttons as the criterion actually accepts, never more. */
function CriteriaRow({ label, value, answers, onChange }: {
  label: string; value: CriteriaAnswer; answers: CriteriaAnswer[];
  onChange: (next: CriteriaAnswer) => void;
}) {
  return (
    <div className="rl-tri">
      <span className="rl-tri-label">{label}</span>
      <div className="by-answer-group" role="group" aria-label={label}>
        {answers.map((a) => (
          <button
            key={a} type="button"
            className={a.toLowerCase()}
            aria-pressed={value === a}
            onClick={() => onChange(a)}
          >
            {CRITERIA_ANSWER_LABELS[a]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function BuyerFormDrawer({
  buyer, contact, operatorId, knownMarkets, onClose, onSaved,
}: {
  /** Undefined for Add; the existing record for Edit. */
  buyer?: Buyer;
  /** The primary contact, when editing. */
  contact?: BuyerContact;
  operatorId: string;
  knownMarkets: string[];
  onClose: () => void;
  onSaved: (buyer: Buyer) => void;
}) {
  const isEdit = !!buyer;
  const [draft, setDraft] = useState<Buyer>(() => buyer ?? newBuyer(operatorId));
  const [contactDraft, setContactDraft] = useState<BuyerContact>(
    () => contact ?? newBuyerContact(operatorId, buyer?.id ?? '', { isPrimary: true }),
  );

  const box = draft.buyBox;
  const [marketsText, setMarketsText] = useState(() => box.markets.join(', '));
  const [countiesText, setCountiesText] = useState(() => box.counties.join(', '));
  const [citiesText, setCitiesText] = useState(() => box.cities.join(', '));
  const [zipsText, setZipsText] = useState(() => box.zipCodes.join(', '));
  const [tagsText, setTagsText] = useState(() => (buyer?.tags ?? []).join(', '));
  const [minPrice, setMinPrice] = useState(() => money(box.minPurchasePriceCents));
  const [maxPrice, setMaxPrice] = useState(() => money(box.maxPurchasePriceCents));
  const [minArv, setMinArv] = useState(() => money(box.minArvCents));
  const [maxArv, setMaxArv] = useState(() => money(box.maxArvCents));
  const [minFee, setMinFee] = useState(() => money(box.minimumAssignmentSpreadCents));
  const [maxCapacity, setMaxCapacity] = useState(() => money(draft.funding.maxPurchaseCapacityCents));
  const [typicalEmd, setTypicalEmd] = useState(() => money(draft.funding.typicalEmdCents));
  const [pofAmount, setPofAmount] = useState(() => money(draft.proofOfFunds.verifiedAmountCents));
  const [avgFee, setAvgFee] = useState(() => money(draft.averageAssignmentFeeCents));

  const [showAllCriteria, setShowAllCriteria] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof Buyer>(key: K, value: Buyer[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setBox = <K extends keyof Buyer['buyBox']>(key: K, value: Buyer['buyBox'][K]) =>
    setDraft((d) => ({ ...d, buyBox: { ...d.buyBox, [key]: value } }));
  const setFunding = <K extends keyof Buyer['funding']>(key: K, value: Buyer['funding'][K]) =>
    setDraft((d) => ({ ...d, funding: { ...d.funding, [key]: value } }));
  const setPof = <K extends keyof Buyer['proofOfFunds']>(key: K, value: Buyer['proofOfFunds'][K]) =>
    setDraft((d) => ({ ...d, proofOfFunds: { ...d.proofOfFunds, [key]: value } }));
  const setCriterion = (key: keyof Buyer['criteria'], value: CriteriaAnswer) =>
    setDraft((d) => ({ ...d, criteria: { ...d.criteria, [key]: value } }));

  const toggle = <K extends 'buyerTypes' | 'strategies' | 'dealPreferences' | 'preferredContactMethod'>(
    key: K, value: Buyer[K][number],
  ) => setDraft((d) => {
    const list = d[key] as Buyer[K][number][];
    return {
      ...d,
      [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
    };
  });

  const togglePropertyType = (value: PropertyType) => setDraft((d) => {
    const list = d.buyBox.propertyTypes;
    return {
      ...d,
      buyBox: {
        ...d.buyBox,
        propertyTypes: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      },
    };
  });

  const togglePurchaseMethod = (value: PurchaseMethod) => setDraft((d) => {
    const list = d.funding.purchaseMethods;
    return {
      ...d,
      funding: {
        ...d.funding,
        purchaseMethods: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      },
    };
  });

  const nameOk = !!(draft.displayName.trim() || draft.organizationName.trim());

  const criteriaDefs = useMemo(
    () => (showAllCriteria ? CRITERIA_DEFS : CRITERIA_DEFS.filter((d) => d.primary)),
    [showAllCriteria],
  );

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      // Promote the typed company name to a real BuyerOrganization. The name stays on the
      // buyer either way, so a half-filled record is still complete enough to use.
      const org = await resolveBuyerOrganization(draft.organizationName, operatorId);
      const payload: Buyer = {
        ...draft,
        organizationId: org?.id ?? '',
        tags: parseList(tagsText),
        averageAssignmentFeeCents: parseCurrencyToCents(avgFee),
        buyBox: {
          ...draft.buyBox,
          markets: parseList(marketsText),
          counties: parseList(countiesText),
          cities: parseList(citiesText),
          zipCodes: parseList(zipsText),
          minPurchasePriceCents: parseCurrencyToCents(minPrice),
          maxPurchasePriceCents: parseCurrencyToCents(maxPrice),
          minArvCents: parseCurrencyToCents(minArv),
          maxArvCents: parseCurrencyToCents(maxArv),
          minimumAssignmentSpreadCents: parseCurrencyToCents(minFee),
        },
        funding: {
          ...draft.funding,
          maxPurchaseCapacityCents: parseCurrencyToCents(maxCapacity),
          typicalEmdCents: parseCurrencyToCents(typicalEmd),
        },
        proofOfFunds: {
          ...draft.proofOfFunds,
          verifiedAmountCents: parseCurrencyToCents(pofAmount),
        },
      };

      if (isEdit) {
        const saved = await saveBuyer(payload, operatorId);
        // The primary contact is edited alongside the buyer; a blank one is simply not
        // written, so an operator who never fills it in does not get an empty person record.
        const hasContact = !!(contactDraft.firstName.trim() || contactDraft.lastName.trim()
          || contactDraft.email.trim() || contactDraft.mobilePhone.trim() || contactDraft.phone.trim());
        if (hasContact) {
          await saveBuyerContact(
            { ...contactDraft, buyerId: saved.id, isPrimary: true }, operatorId,
          );
        }
        onSaved(saved);
      } else {
        const saved = await createBuyerWithContact({
          buyer: payload, contact: contactDraft, operatorId,
        });
        onSaved(saved);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pp-drawer-overlay" role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pp-drawer" role="dialog" aria-modal="true"
        aria-label={isEdit ? 'Edit buyer' : 'Add buyer'}>
        <div className="pp-drawer-head">
          <div>
            <h2>{isEdit ? 'Edit Buyer' : 'Add Buyer'}</h2>
            <p>
              Only a name is required. Everything else can be filled in as you learn it — and
              anything left blank simply does not take part in matching.
            </p>
          </div>
          <button type="button" className="pp-btn small" onClick={onClose}>✕ Close</button>
        </div>

        <div className="pp-drawer-body">
          {error && <div className="notice error small" role="alert">{error}</div>}

          <section className="rl-form-section">
            <h3>Identity</h3>
            <div className="rl-form-grid">
              <div className="rl-span-2">
                <label htmlFor="by-name">Buyer / Company Name</label>
                <input id="by-name" value={draft.displayName}
                  placeholder="e.g. Sunrise Equity Group"
                  onChange={(e) => set('displayName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-org">Legal Entity</label>
                <input id="by-org" value={draft.organizationName}
                  placeholder="e.g. Sunrise Equity Group LLC"
                  onChange={(e) => set('organizationName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-website">Website</label>
                <input id="by-website" value={draft.website} placeholder="sunriseequity.com"
                  onChange={(e) => set('website', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-status">Status</label>
                <select id="by-status" value={draft.status}
                  onChange={(e) => set('status', e.target.value as BuyerStatus)}>
                  {BUYER_STATUSES.map((s) => (
                    <option key={s} value={s}>{BUYER_STATUS_LABELS[s]}</option>
                  ))}
                </select>
                <p className="rl-form-hint">
                  Preferred is a judgement about the relationship — it is never awarded
                  automatically from a deal count.
                </p>
              </div>
              <div>
                <label htmlFor="by-source">Lead Source</label>
                <input id="by-source" list="by-source-options" value={draft.leadSource}
                  onChange={(e) => set('leadSource', e.target.value)} />
                <datalist id="by-source-options">
                  {BUYER_LEAD_SOURCES.map((s) => <option key={s} value={s} />)}
                </datalist>
              </div>
              <ChipGroup
                legend="Buyer Type" options={BUYER_TYPES} labels={BUYER_TYPE_LABELS}
                selected={draft.buyerTypes} onToggle={(v: BuyerType) => toggle('buyerTypes', v)}
              />
              <ChipGroup
                legend="Investment Strategy" options={BUYER_STRATEGIES} labels={BUYER_STRATEGY_LABELS}
                selected={draft.strategies} onToggle={(v: BuyerStrategy) => toggle('strategies', v)}
              />
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Primary Contact</h3>
            <div className="rl-form-grid">
              <div>
                <label htmlFor="by-c-first">First Name</label>
                <input id="by-c-first" value={contactDraft.firstName}
                  onChange={(e) => setContactDraft((c) => ({ ...c, firstName: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="by-c-last">Last Name</label>
                <input id="by-c-last" value={contactDraft.lastName}
                  onChange={(e) => setContactDraft((c) => ({ ...c, lastName: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="by-c-role">Role</label>
                <input id="by-c-role" value={contactDraft.role} placeholder="Acquisitions Manager"
                  onChange={(e) => setContactDraft((c) => ({ ...c, role: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="by-c-mobile">Mobile</label>
                <input id="by-c-mobile" type="tel" value={contactDraft.mobilePhone}
                  onChange={(e) => setContactDraft((c) => ({ ...c, mobilePhone: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="by-c-phone">Direct Phone</label>
                <input id="by-c-phone" type="tel" value={contactDraft.phone}
                  onChange={(e) => setContactDraft((c) => ({ ...c, phone: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="by-c-email">Email</label>
                <input id="by-c-email" type="email" value={contactDraft.email}
                  onChange={(e) => setContactDraft((c) => ({ ...c, email: e.target.value }))} />
              </div>
              <p className="rl-form-hint rl-span-2">
                Additional contacts are supported by the record and can be added later — this
                drawer edits the primary one.
              </p>
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Buy Box</h3>
            <p className="rl-form-hint" style={{ marginBottom: 8 }}>
              These are the bounds the matching engine uses. A bound you leave blank does not
              take part — it is never read as "anything goes".
            </p>
            <div className="rl-form-grid">
              <div className="rl-span-2">
                <label htmlFor="by-markets">Markets</label>
                <input id="by-markets" list="by-market-options" value={marketsText}
                  placeholder="Palm Beach County, Broward"
                  onChange={(e) => setMarketsText(e.target.value)} />
                <datalist id="by-market-options">
                  {knownMarkets.map((m) => <option key={m} value={m} />)}
                </datalist>
                <p className="rl-form-hint">Comma separated.</p>
              </div>
              <div>
                <label htmlFor="by-counties">Counties</label>
                <input id="by-counties" value={countiesText} placeholder="Palm Beach, Broward"
                  onChange={(e) => setCountiesText(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-cities">Cities</label>
                <input id="by-cities" value={citiesText} placeholder="West Palm Beach, Delray Beach"
                  onChange={(e) => setCitiesText(e.target.value)} />
              </div>
              <div className="rl-span-2">
                <label htmlFor="by-zips">ZIP Codes</label>
                <input id="by-zips" value={zipsText} placeholder="33461, 33460, 33406"
                  onChange={(e) => setZipsText(e.target.value)} />
              </div>
              <ChipGroup
                legend="Property Types" options={PROPERTY_TYPES}
                labels={Object.fromEntries(PROPERTY_TYPES.map((t) => [t, propertyTypeShortLabel(t)])) as Record<PropertyType, string>}
                selected={draft.buyBox.propertyTypes}
                onToggle={togglePropertyType}
              />
              <div>
                <label htmlFor="by-min-beds">Min Beds</label>
                <input id="by-min-beds" inputMode="numeric" value={box.minBeds ?? ''}
                  onChange={(e) => setBox('minBeds', toInt(e.target.value))} />
              </div>
              <div>
                <label htmlFor="by-min-baths">Min Baths</label>
                <input id="by-min-baths" inputMode="decimal" value={box.minBaths ?? ''}
                  onChange={(e) => setBox('minBaths', toInt(e.target.value))} />
              </div>
              <div>
                <label htmlFor="by-min-price">Min Purchase Price</label>
                <input id="by-min-price" inputMode="decimal" value={minPrice} placeholder="$90,000"
                  onChange={(e) => setMinPrice(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-max-price">Max Purchase Price</label>
                <input id="by-max-price" inputMode="decimal" value={maxPrice} placeholder="$300,000"
                  onChange={(e) => setMaxPrice(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-min-arv">Min ARV</label>
                <input id="by-min-arv" inputMode="decimal" value={minArv} placeholder="$120,000"
                  onChange={(e) => setMinArv(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-max-arv">Max ARV</label>
                <input id="by-max-arv" inputMode="decimal" value={maxArv} placeholder="$450,000"
                  onChange={(e) => setMaxArv(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-rehab-min">Rehab Tolerance (from)</label>
                <select id="by-rehab-min" value={box.rehabToleranceMin ?? ''}
                  onChange={(e) => setBox('rehabToleranceMin', (e.target.value || null) as RehabTolerance | null)}>
                  <option value="">Not set</option>
                  {REHAB_TOLERANCES.map((r) => (
                    <option key={r} value={r}>{REHAB_TOLERANCE_LABELS[r]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="by-rehab-max">Rehab Tolerance (to)</label>
                <select id="by-rehab-max" value={box.rehabToleranceMax ?? ''}
                  onChange={(e) => setBox('rehabToleranceMax', (e.target.value || null) as RehabTolerance | null)}>
                  <option value="">Not set</option>
                  {REHAB_TOLERANCES.map((r) => (
                    <option key={r} value={r}>{REHAB_TOLERANCE_LABELS[r]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="by-min-fee">Min Potential Fee</label>
                <input id="by-min-fee" inputMode="decimal" value={minFee} placeholder="$12,000"
                  onChange={(e) => setMinFee(e.target.value)} />
                <p className="rl-form-hint">
                  The smallest spread that makes a deal worth sending them.
                </p>
              </div>
              <div>
                <label htmlFor="by-close-min">Close In (days, from / to)</label>
                <div className="by-range-pair">
                  <input id="by-close-min" inputMode="numeric" value={box.preferredCloseDaysMin ?? ''}
                    placeholder="7"
                    onChange={(e) => setBox('preferredCloseDaysMin', toInt(e.target.value))} />
                  <span className="by-range-dash" aria-hidden="true">–</span>
                  <input inputMode="numeric" value={box.preferredCloseDaysMax ?? ''}
                    aria-label="Close in, maximum days" placeholder="14"
                    onChange={(e) => setBox('preferredCloseDaysMax', toInt(e.target.value))} />
                </div>
              </div>
              <div className="rl-span-2">
                <label htmlFor="by-box-notes">Buy Box Notes</label>
                <textarea id="by-box-notes" value={box.notes}
                  placeholder="Colour on the box — never a substitute for the bounds above."
                  onChange={(e) => setBox('notes', e.target.value)} />
              </div>
            </div>
          </section>

          <section className="rl-form-section">
            <h3>
              Buyer Criteria
              <button type="button" className="pp-link" style={{ marginLeft: 10, fontWeight: 600 }}
                onClick={() => setShowAllCriteria((s) => !s)}>
                {showAllCriteria ? 'Show fewer' : `Show all ${CRITERIA_DEFS.length}`}
              </button>
            </h3>
            <p className="rl-form-hint" style={{ marginBottom: 8 }}>
              Leave anything you have not asked about as Unknown. An unknown criterion is
              skipped by the matching engine; a guessed "No" would hide deals from this buyer.
            </p>
            {criteriaDefs.map((def) => (
              <CriteriaRow
                key={def.key} label={def.label} answers={def.answers}
                value={draft.criteria[def.key]}
                onChange={(v) => setCriterion(def.key, v)}
              />
            ))}
          </section>

          <section className="rl-form-section">
            <h3>Funding &amp; Proof of Funds</h3>
            <div className="rl-form-grid">
              <ChipGroup
                legend="Purchase Method" options={PURCHASE_METHODS} labels={PURCHASE_METHOD_LABELS}
                selected={draft.funding.purchaseMethods}
                onToggle={togglePurchaseMethod}
              />
              <div>
                <label htmlFor="by-funding-source">Funding Source</label>
                <input id="by-funding-source" value={draft.funding.fundingSource}
                  onChange={(e) => setFunding('fundingSource', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-lender">Lender</label>
                <input id="by-lender" value={draft.funding.lender}
                  onChange={(e) => setFunding('lender', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-capacity-amount">Max Purchase Capacity</label>
                <input id="by-capacity-amount" inputMode="decimal" value={maxCapacity}
                  placeholder="$1,500,000" onChange={(e) => setMaxCapacity(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-emd">Typical EMD</label>
                <input id="by-emd" inputMode="decimal" value={typicalEmd} placeholder="$5,000"
                  onChange={(e) => setTypicalEmd(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-inspection">Typical Inspection Period (days)</label>
                <input id="by-inspection" inputMode="numeric"
                  value={draft.funding.typicalInspectionDays ?? ''}
                  onChange={(e) => setFunding('typicalInspectionDays', toInt(e.target.value))} />
              </div>
              <div>
                <label htmlFor="by-close-days">Typical Close Time (days)</label>
                <input id="by-close-days" inputMode="numeric"
                  value={draft.funding.typicalCloseDays ?? ''}
                  onChange={(e) => setFunding('typicalCloseDays', toInt(e.target.value))} />
              </div>

              <div>
                <label htmlFor="by-pof-status">Proof of Funds</label>
                <select id="by-pof-status" value={draft.proofOfFunds.status}
                  onChange={(e) => setPof('status', e.target.value as ProofOfFundsStatus)}>
                  {PROOF_OF_FUNDS_STATUSES.map((s) => (
                    <option key={s} value={s}>{PROOF_OF_FUNDS_LABELS[s]}</option>
                  ))}
                </select>
                <p className="rl-form-hint">
                  Received means a document is on file. Verified means someone checked it.
                  They are not the same claim.
                </p>
              </div>
              <div>
                <label htmlFor="by-pof-amount">Verified Amount</label>
                <input id="by-pof-amount" inputMode="decimal" value={pofAmount}
                  placeholder="$400,000" onChange={(e) => setPofAmount(e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-pof-ref">Document Reference</label>
                <input id="by-pof-ref" value={draft.proofOfFunds.documentReference}
                  placeholder="Bank letter, emailed 2026-08-14"
                  onChange={(e) => setPof('documentReference', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-pof-expires">Expires</label>
                <input id="by-pof-expires" type="date"
                  value={localDateOnly(draft.proofOfFunds.expiresAt)}
                  onChange={(e) => setPof('expiresAt', e.target.value
                    ? new Date(`${e.target.value}T12:00:00`).toISOString() : '')} />
              </div>
              <div>
                <label htmlFor="by-capacity">Buying Capacity</label>
                <select id="by-capacity" value={draft.buyingCapacity ?? ''}
                  onChange={(e) => set('buyingCapacity', (e.target.value || null) as BuyingCapacity | null)}>
                  <option value="">Derive from recorded evidence</option>
                  {BUYING_CAPACITIES.map((c) => (
                    <option key={c} value={c}>{BUYING_CAPACITY_LABELS[c]}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Communication &amp; Deal Preferences</h3>
            <div className="rl-form-grid">
              <ChipGroup
                legend="Preferred Contact" options={CONTACT_METHODS} labels={CONTACT_METHOD_LABELS}
                selected={draft.preferredContactMethod}
                onToggle={(v: ContactMethod) => toggle('preferredContactMethod', v)}
              />
              <div>
                <label htmlFor="by-best-time">Best Time to Call</label>
                <input id="by-best-time" value={draft.bestTimeToCall} placeholder="9am – 5pm"
                  onChange={(e) => set('bestTimeToCall', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-assistant">Assistant</label>
                <input id="by-assistant" value={draft.assistantName}
                  onChange={(e) => set('assistantName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-acq-email">Acquisitions Email</label>
                <input id="by-acq-email" type="email" value={draft.acquisitionsEmail}
                  placeholder="deals@sunriseequity.com"
                  onChange={(e) => set('acquisitionsEmail', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-disp-email">Disposition Email</label>
                <input id="by-disp-email" type="email" value={draft.dispositionEmail}
                  onChange={(e) => set('dispositionEmail', e.target.value)} />
              </div>
              <div>
                <label htmlFor="by-title">Attorney / Title</label>
                <input id="by-title" value={draft.titleCompany} placeholder="Sunrise Title Group"
                  onChange={(e) => set('titleCompany', e.target.value)} />
              </div>
              <ChipGroup
                legend="How they want deals presented" options={BUYER_DEAL_PREFERENCES}
                labels={BUYER_DEAL_PREFERENCE_LABELS}
                selected={draft.dealPreferences}
                onToggle={(v: BuyerDealPreference) => toggle('dealPreferences', v)}
              />
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Relationship</h3>
            <div className="rl-form-grid">
              <div>
                <label htmlFor="by-deals-closed">Deals Closed</label>
                <input id="by-deals-closed" inputMode="numeric" value={draft.dealsClosed ?? ''}
                  placeholder="Leave blank if not counted"
                  onChange={(e) => set('dealsClosed', toInt(e.target.value))} />
              </div>
              <div>
                <label htmlFor="by-avg-fee">Avg Assignment Fee</label>
                <input id="by-avg-fee" inputMode="decimal" value={avgFee}
                  placeholder="Leave blank to average from closed deals"
                  onChange={(e) => setAvgFee(e.target.value)} />
              </div>
              <div className="rl-span-2">
                <label htmlFor="by-tags">Tags</label>
                <input id="by-tags" value={tagsText} placeholder="comma separated"
                  onChange={(e) => setTagsText(e.target.value)} />
              </div>
              <div className="rl-span-2">
                <label htmlFor="by-notes">Notes</label>
                <textarea id="by-notes" value={draft.notes}
                  onChange={(e) => set('notes', e.target.value)} />
              </div>
            </div>
          </section>
        </div>

        <div className="pp-drawer-foot">
          <button type="button" className="pp-btn primary" disabled={busy || !nameOk}
            onClick={() => void submit()}>
            {isEdit ? 'Save changes' : 'Add buyer'}
          </button>
          {!nameOk && <span className="small muted">A buyer or company name is required.</span>}
          <button type="button" className="pp-btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
