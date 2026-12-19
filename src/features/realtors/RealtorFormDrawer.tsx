/**
 * Add / Edit Realtor — one form, two entry points.
 *
 * Add and Edit are the same drawer because they capture the same record; splitting them
 * would guarantee a field that exists in one and not the other. Only the title, the primary
 * button and whether the fields start populated differ.
 *
 * Nothing but a name (or a brokerage) is required. Agent details arrive gradually — a phone
 * number from a listing, a brokerage from a business card, working preferences after the
 * first real conversation — and a form that demands the whole picture up front gets
 * abandoned, which means the agent never gets recorded at all.
 *
 * Every working preference defaults to Unknown and stays there until someone answers it. A
 * form that defaults them to "No" would manufacture facts about agents nobody has spoken to.
 */

import { useMemo, useState } from 'react';
import type { PropertyType, Realtor, RealtorDealType } from '../../domain/types';
import type {
  AgentType, ContactMethod, InvestorFriendlyScore, RealtorSpecialty, RealtorStatus, TriState,
} from '../../domain/realtor';
import {
  AGENT_TYPES, AGENT_TYPE_LABELS, CONTACT_METHODS, CONTACT_METHOD_LABELS,
  INVESTOR_FRIENDLY_SCORES, INVESTOR_FRIENDLY_SCORE_LABELS, PREFERENCE_DEFS,
  REALTOR_DEAL_TYPES, REALTOR_DEAL_TYPE_LABELS, REALTOR_LEAD_SOURCES, REALTOR_SPECIALTIES,
  REALTOR_SPECIALTY_LABELS, REALTOR_STATUSES, REALTOR_STATUS_LABELS, propertyTypeShortLabel,
} from '../../domain/realtor';
import { PROPERTY_TYPES } from '../../domain/propertyList';
import { newRealtor } from '../../domain/factories';
import { parseCurrencyToCents } from '../../domain/money';
import { createRealtor, resolveBrokerage, saveRealtor } from '../../services/realtorService';

/** Comma/newline separated free text ⇄ a string array, trimmed and de-duplicated. */
function parseList(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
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

function TriRow({ label, value, onChange }: {
  label: string; value: TriState; onChange: (next: TriState) => void;
}) {
  return (
    <div className="rl-tri">
      <span className="rl-tri-label">{label}</span>
      <div className="rl-tri-group" role="group" aria-label={label}>
        {(['YES', 'NO', 'UNKNOWN'] as TriState[]).map((v) => (
          <button
            key={v} type="button"
            className={v.toLowerCase()}
            aria-pressed={value === v}
            onClick={() => onChange(v)}
          >
            {v === 'UNKNOWN' ? 'Unknown' : v === 'YES' ? 'Yes' : 'No'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RealtorFormDrawer({ realtor, operatorId, knownMarkets, onClose, onSaved }: {
  /** Undefined for Add; the existing record for Edit. */
  realtor?: Realtor;
  operatorId: string;
  knownMarkets: string[];
  onClose: () => void;
  onSaved: (realtor: Realtor) => void;
}) {
  const isEdit = !!realtor;
  const [draft, setDraft] = useState<Realtor>(() => realtor ?? newRealtor(operatorId));
  const [marketsText, setMarketsText] = useState(() => (realtor?.markets ?? []).join(', '));
  const [zipsText, setZipsText] = useState(() => (realtor?.zipCodes ?? []).join(', '));
  const [tagsText, setTagsText] = useState(() => (realtor?.tags ?? []).join(', '));
  const [minPrice, setMinPrice] = useState(() => (realtor?.minPriceCents ? String(realtor.minPriceCents / 100) : ''));
  const [maxPrice, setMaxPrice] = useState(() => (realtor?.maxPriceCents ? String(realtor.maxPriceCents / 100) : ''));
  const [showAllPreferences, setShowAllPreferences] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof Realtor>(key: K, value: Realtor[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const toggle = <K extends 'agentTypes' | 'specialties' | 'propertyTypes' | 'dealTypes' | 'preferredContactMethod' | 'respondsBestBy'>(
    key: K, value: Realtor[K][number],
  ) => setDraft((d) => {
    const list = d[key] as Realtor[K][number][];
    return {
      ...d,
      [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
    };
  });

  const setPreference = (key: keyof Realtor['preferences'], value: TriState) =>
    setDraft((d) => ({ ...d, preferences: { ...d.preferences, [key]: value } }));

  const nameOk = !!(draft.firstName.trim() || draft.lastName.trim()
    || draft.displayName.trim() || draft.brokerageName.trim());

  const preferenceDefs = useMemo(
    () => (showAllPreferences ? PREFERENCE_DEFS : PREFERENCE_DEFS.filter((d) => d.primary)),
    [showAllPreferences],
  );

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      // Promote the typed brokerage name to a real Brokerage record. The name stays on the
      // realtor either way, so a half-filled record is still complete enough to use.
      const brokerage = await resolveBrokerage(draft.brokerageName, operatorId);
      const payload: Realtor = {
        ...draft,
        brokerageId: brokerage?.id ?? '',
        markets: parseList(marketsText),
        zipCodes: parseList(zipsText),
        tags: parseList(tagsText),
        minPriceCents: parseCurrencyToCents(minPrice),
        maxPriceCents: parseCurrencyToCents(maxPrice),
      };
      const saved = isEdit
        ? await saveRealtor(payload, operatorId)
        : await createRealtor(payload, operatorId);
      onSaved(saved);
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
        aria-label={isEdit ? 'Edit realtor' : 'Add realtor'}>
        <div className="pp-drawer-head">
          <div>
            <h2>{isEdit ? 'Edit Realtor' : 'Add Realtor'}</h2>
            <p>
              Only a name or a brokerage is required. Everything else can be filled in as you
              learn it.
            </p>
          </div>
          <button type="button" className="pp-btn small" onClick={onClose}>✕ Close</button>
        </div>

        <div className="pp-drawer-body">
          {error && <div className="notice error small" role="alert">{error}</div>}

          <section className="rl-form-section">
            <h3>Identity</h3>
            <div className="rl-form-grid">
              <div>
                <label htmlFor="rl-first">First Name</label>
                <input id="rl-first" value={draft.firstName}
                  onChange={(e) => set('firstName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-last">Last Name</label>
                <input id="rl-last" value={draft.lastName}
                  onChange={(e) => set('lastName', e.target.value)} />
              </div>
              <div className="rl-span-2">
                <label htmlFor="rl-display">Display Name</label>
                <input id="rl-display" value={draft.displayName}
                  placeholder="How they appear in the list — defaults to first + last"
                  onChange={(e) => set('displayName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-brokerage">Brokerage</label>
                <input id="rl-brokerage" value={draft.brokerageName}
                  placeholder="e.g. Mitchell Realty Group"
                  onChange={(e) => set('brokerageName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-license">License #</label>
                <input id="rl-license" value={draft.licenseNumber}
                  onChange={(e) => set('licenseNumber', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-status">Status</label>
                <select id="rl-status" value={draft.status}
                  onChange={(e) => set('status', e.target.value as RealtorStatus)}>
                  {REALTOR_STATUSES.map((s) => (
                    <option key={s} value={s}>{REALTOR_STATUS_LABELS[s]}</option>
                  ))}
                </select>
                <p className="rl-form-hint">
                  Preferred is a judgement about the relationship — it is never awarded
                  automatically from a deal count.
                </p>
              </div>
              <div>
                <label htmlFor="rl-source">Lead Source</label>
                <input id="rl-source" list="rl-source-options" value={draft.leadSource}
                  onChange={(e) => set('leadSource', e.target.value)} />
                <datalist id="rl-source-options">
                  {REALTOR_LEAD_SOURCES.map((s) => <option key={s} value={s} />)}
                </datalist>
              </div>
              <ChipGroup
                legend="Agent Type" options={AGENT_TYPES} labels={AGENT_TYPE_LABELS}
                selected={draft.agentTypes} onToggle={(v: AgentType) => toggle('agentTypes', v)}
              />
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Contact</h3>
            <div className="rl-form-grid">
              <div>
                <label htmlFor="rl-mobile">Cell Phone</label>
                <input id="rl-mobile" type="tel" value={draft.mobilePhone}
                  onChange={(e) => set('mobilePhone', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-phone">Direct Phone</label>
                <input id="rl-phone" type="tel" value={draft.phone}
                  onChange={(e) => set('phone', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-office-phone">Office Phone</label>
                <input id="rl-office-phone" type="tel" value={draft.officePhone}
                  onChange={(e) => set('officePhone', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-email">Primary Email</label>
                <input id="rl-email" type="email" value={draft.email}
                  onChange={(e) => set('email', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-office-email">Office Email</label>
                <input id="rl-office-email" type="email" value={draft.officeEmail}
                  onChange={(e) => set('officeEmail', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-second-email">Secondary Email</label>
                <input id="rl-second-email" type="email" value={draft.secondaryEmail}
                  onChange={(e) => set('secondaryEmail', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-website">Website</label>
                <input id="rl-website" value={draft.website} placeholder="smitchellrealty.com"
                  onChange={(e) => set('website', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-best-time">Best Time to Call</label>
                <input id="rl-best-time" value={draft.bestTimeToCall} placeholder="9am – 6pm"
                  onChange={(e) => set('bestTimeToCall', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-assistant">Assistant</label>
                <input id="rl-assistant" value={draft.assistantName}
                  onChange={(e) => set('assistantName', e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-assistant-email">Assistant Email</label>
                <input id="rl-assistant-email" type="email" value={draft.assistantEmail}
                  onChange={(e) => set('assistantEmail', e.target.value)} />
              </div>
              <ChipGroup
                legend="Preferred Contact" options={CONTACT_METHODS} labels={CONTACT_METHOD_LABELS}
                selected={draft.preferredContactMethod}
                onToggle={(v: ContactMethod) => toggle('preferredContactMethod', v)}
              />
              <ChipGroup
                legend="Responds Best By" options={CONTACT_METHODS} labels={CONTACT_METHOD_LABELS}
                selected={draft.respondsBestBy}
                onToggle={(v: ContactMethod) => toggle('respondsBestBy', v)}
              />
            </div>
          </section>

          <section className="rl-form-section">
            <h3>Coverage</h3>
            <div className="rl-form-grid">
              <div className="rl-span-2">
                <label htmlFor="rl-markets">Markets</label>
                <input id="rl-markets" list="rl-market-options" value={marketsText}
                  placeholder="Palm Beach County, Broward"
                  onChange={(e) => setMarketsText(e.target.value)} />
                <datalist id="rl-market-options">
                  {knownMarkets.map((m) => <option key={m} value={m} />)}
                </datalist>
                <p className="rl-form-hint">Comma separated.</p>
              </div>
              <div className="rl-span-2">
                <label htmlFor="rl-zips">ZIPs</label>
                <input id="rl-zips" value={zipsText} placeholder="33461, 33460, 33406"
                  onChange={(e) => setZipsText(e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-min-price">Min Price</label>
                <input id="rl-min-price" inputMode="decimal" value={minPrice} placeholder="$90,000"
                  onChange={(e) => setMinPrice(e.target.value)} />
              </div>
              <div>
                <label htmlFor="rl-max-price">Max Price</label>
                <input id="rl-max-price" inputMode="decimal" value={maxPrice} placeholder="$450,000"
                  onChange={(e) => setMaxPrice(e.target.value)} />
              </div>
              <ChipGroup
                legend="Specialties" options={REALTOR_SPECIALTIES} labels={REALTOR_SPECIALTY_LABELS}
                selected={draft.specialties}
                onToggle={(v: RealtorSpecialty) => toggle('specialties', v)}
              />
              <ChipGroup
                legend="Property Types" options={PROPERTY_TYPES}
                labels={Object.fromEntries(PROPERTY_TYPES.map((t) => [t, propertyTypeShortLabel(t)])) as Record<PropertyType, string>}
                selected={draft.propertyTypes}
                onToggle={(v: PropertyType) => toggle('propertyTypes', v)}
              />
              <ChipGroup
                legend="Deal Types" options={REALTOR_DEAL_TYPES} labels={REALTOR_DEAL_TYPE_LABELS}
                selected={draft.dealTypes}
                onToggle={(v: RealtorDealType) => toggle('dealTypes', v)}
              />
              <div className="rl-span-2">
                <label htmlFor="rl-coverage-notes">Coverage Notes</label>
                <textarea id="rl-coverage-notes" value={draft.coverageNotes}
                  placeholder="Strong in coastal and inland areas of PBC and Broward."
                  onChange={(e) => set('coverageNotes', e.target.value)} />
              </div>
            </div>
          </section>

          <section className="rl-form-section">
            <h3>
              Working Preferences
              <button type="button" className="pp-link" style={{ marginLeft: 10, fontWeight: 600 }}
                onClick={() => setShowAllPreferences((s) => !s)}>
                {showAllPreferences ? 'Show fewer' : `Show all ${PREFERENCE_DEFS.length}`}
              </button>
            </h3>
            <p className="rl-form-hint" style={{ marginBottom: 8 }}>
              Leave anything you have not asked about as Unknown. The investor-friendly read is
              derived from these answers, and a guess here becomes a guess there.
            </p>
            {preferenceDefs.map((def) => (
              <TriRow
                key={def.key} label={def.label} value={draft.preferences[def.key]}
                onChange={(v) => setPreference(def.key, v)}
              />
            ))}
          </section>

          <section className="rl-form-section">
            <h3>Relationship</h3>
            <div className="rl-form-grid">
              <div>
                <label htmlFor="rl-score">Investor-Friendly Score</label>
                <select
                  id="rl-score"
                  value={draft.investorFriendlyScore ?? ''}
                  onChange={(e) => set('investorFriendlyScore',
                    (e.target.value || null) as InvestorFriendlyScore | null)}
                >
                  <option value="">Derive from working preferences</option>
                  {INVESTOR_FRIENDLY_SCORES.map((s) => (
                    <option key={s} value={s}>{INVESTOR_FRIENDLY_SCORE_LABELS[s]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rl-deals">Deals Together</label>
                <input id="rl-deals" inputMode="numeric" value={draft.dealsTogether ?? ''}
                  placeholder="Leave blank if not counted"
                  onChange={(e) => {
                    const n = e.target.value.trim() === '' ? null : Number(e.target.value);
                    set('dealsTogether', n !== null && Number.isFinite(n) ? n : null);
                  }} />
              </div>
              <div>
                <label htmlFor="rl-response">Avg Response Time (hours)</label>
                <input id="rl-response" inputMode="decimal"
                  value={draft.averageResponseMinutes === null ? '' : String(draft.averageResponseMinutes / 60)}
                  placeholder="Leave blank if not measured"
                  onChange={(e) => {
                    const n = e.target.value.trim() === '' ? null : Number(e.target.value);
                    set('averageResponseMinutes',
                      n !== null && Number.isFinite(n) ? Math.round(n * 60) : null);
                  }} />
              </div>
              <div>
                <label htmlFor="rl-tags">Tags</label>
                <input id="rl-tags" value={tagsText} placeholder="comma separated"
                  onChange={(e) => setTagsText(e.target.value)} />
              </div>
              <div className="rl-span-2">
                <label htmlFor="rl-notes">Notes</label>
                <textarea id="rl-notes" value={draft.notes}
                  onChange={(e) => set('notes', e.target.value)} />
              </div>
            </div>
          </section>
        </div>

        <div className="pp-drawer-foot">
          <button type="button" className="pp-btn primary" disabled={busy || !nameOk}
            onClick={() => void submit()}>
            {isEdit ? 'Save changes' : 'Add realtor'}
          </button>
          {!nameOk && <span className="small muted">A name or a brokerage is required.</span>}
          <button type="button" className="pp-btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
