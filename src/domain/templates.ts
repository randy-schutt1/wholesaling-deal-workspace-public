// Email template rendering — spec §10. Variable allowlist only; missing variables are
// surfaced, never invented. Output is plain text (rendered as text in the UI).

export const TEMPLATE_VARIABLE_ALLOWLIST = [
  'contact.firstName', 'contact.fullName', 'contact.role',
  'property.fullAddress', 'property.currentAskingPrice',
  'property.address', 'property.city', 'property.state', 'property.zip', 'property.county',
  'property.beds', 'property.baths', 'property.sqft', 'property.yearBuilt', 'property.notes', 'contact.email',
  'offer.amount', 'offer.earnestMoney', 'offer.dueDiligenceDays', 'offer.closingDate',
  'offer.closingTimeframeDays', 'offer.financingType', 'offer.closingCompany',
  'offer.additionalTerms', 'offer.contingencies',
  'property.arv', 'property.arvBasis', 'property.estimatedRepairs', 'property.maximumOffer',
  'operator.name', 'operator.phone', 'operator.email',
] as const;

export type TemplateVariable = (typeof TEMPLATE_VARIABLE_ALLOWLIST)[number];

export interface RenderResult {
  text: string;
  usedVariables: string[];
  /** allowlisted variables present in the template whose value is missing/blank */
  unresolvedVariables: string[];
  /** variables present in the template that are not on the allowlist */
  disallowedVariables: string[];
}

const VAR_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function extractVariables(template: string): string[] {
  const out = new Set<string>();
  for (const m of template.matchAll(VAR_RE)) out.add(m[1]);
  return [...out];
}

/**
 * Substitute allowlisted variables. Missing values leave a visible unresolved marker
 * `⟦MISSING: name⟧`; disallowed variables are left as-is and reported.
 */
export function renderTemplate(template: string, values: Partial<Record<TemplateVariable, string>>): RenderResult {
  const used = new Set<string>();
  const unresolved = new Set<string>();
  const disallowed = new Set<string>();
  const text = template.replace(VAR_RE, (whole, name: string) => {
    if (!(TEMPLATE_VARIABLE_ALLOWLIST as readonly string[]).includes(name)) {
      disallowed.add(name);
      return whole;
    }
    used.add(name);
    const v = values[name as TemplateVariable];
    if (v === undefined || v === null || String(v).trim() === '') {
      unresolved.add(name);
      return `⟦MISSING: ${name}⟧`;
    }
    return String(v);
  });
  return {
    text,
    usedVariables: [...used],
    unresolvedVariables: [...unresolved],
    disallowedVariables: [...disallowed],
  };
}
