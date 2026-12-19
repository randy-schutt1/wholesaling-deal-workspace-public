import type { Contact, ContactRole, PropertyContactRole } from './types';
import { contactFullName } from './factories';

/**
 * The `{…}` placeholders in a script line, filled in from the record being called.
 *
 * The lines an operator reads out loud carry names: "Hi, is this {seller name}?", "your
 * property on {address}". Those facts are already on the property — the lead arrived from
 * LeadZolo with the owner's name and address on it — and reading a token out loud, or
 * glancing at the contacts card mid-sentence to translate one, is the kind of small friction
 * that makes a call sound like a script.
 *
 * A token with nothing behind it is left exactly as written rather than blanked. An empty gap
 * in a spoken line reads as a line with a word missing; the token reads as "this one is
 * yours to fill", which is the truth — and on a script the owner is still editing, it is also
 * how they see which placeholders the workspace knows how to fill.
 */

export interface ScriptTokenContext {
  /** The SELLER contact on the property, when one is linked. */
  sellerName?: string;
  /**
   * Just their first name, for the lines that greet rather than identify. "Is this Jane
   * Doe?" is a check and wants the whole name; "Hi Jane Doe" is a greeting and wants
   * the half of it a person would actually say.
   */
  sellerFirstName?: string;
  /** The LISTING_AGENT contact on the property, when one is linked. */
  agentName?: string;
  /** Street line — what a person says on the phone, not the full postal address. */
  address?: string;
  /** The operator placing the call. */
  operatorName?: string;
}

/**
 * Which context field a token name reads from.
 *
 * Matched on the normalised token text (lowercased, inner spacing collapsed), so `{Agent
 * Name}`, `{agent name}` and `{agent}` are one token. Spelled out rather than derived
 * because these are words the owner types into the wording editor, not identifiers — the
 * synonyms are the point.
 */
const TOKEN_FIELDS: Record<string, keyof ScriptTokenContext> = {
  'seller name': 'sellerName',
  'seller': 'sellerName',
  'owner name': 'sellerName',
  'owner': 'sellerName',
  'name': 'sellerName',
  'seller first name': 'sellerFirstName',
  'first name': 'sellerFirstName',
  'agent name': 'agentName',
  'agent': 'agentName',
  'address': 'address',
  'property address': 'address',
  'street name': 'address',
  'street': 'address',
  'your name': 'operatorName',
  'my name': 'operatorName',
};

/** Replace every known, non-empty token in a script line. Unknown tokens survive untouched. */
export function fillScriptTokens(prompt: string, ctx: ScriptTokenContext): string {
  if (!prompt.includes('{')) return prompt;
  return prompt.replace(/\{([^{}]+)\}/g, (whole, inner: string) => {
    const field = TOKEN_FIELDS[inner.trim().toLowerCase().replace(/\s+/g, ' ')];
    const value = field ? ctx[field]?.trim() : '';
    return value || whole;
  });
}

const AGENT_SIDE: readonly ContactRole[] = ['LISTING_AGENT', 'BUYER_AGENT', 'BROKER'];

/**
 * The names a script is filled with on a call (D-150 audit, script tokens): the PERSON being
 * called — the one selected, and once a call is placed, the one dialled — never simply the first
 * seller or the first agent on the property. With two sellers and two agents, choosing the second
 * seller makes `{seller name}` the second seller; choosing the second agent makes `{agent name}` the
 * second agent. The other side falls back to the property's primary/first contact of that side,
 * because a seller script may still mention the agent and the reverse.
 */
export function scriptTokensForPerson(input: {
  contacts: readonly { contact: Contact; role: Pick<PropertyContactRole, 'role' | 'isPrimary'> }[];
  person: { contactId: string; role: ContactRole } | null;
  address: string;
  operatorName: string;
}): ScriptTokenContext {
  const { contacts, person } = input;
  const chosen = person ? contacts.find((c) => c.contact.id === person.contactId) : undefined;
  const firstOf = (roles: readonly ContactRole[]) => contacts.find((c) => roles.includes(c.role.role) && c.role.isPrimary)
    ?? contacts.find((c) => roles.includes(c.role.role));
  const personRole = person?.role ?? chosen?.role.role;
  const isAgent = !!personRole && AGENT_SIDE.includes(personRole);
  // Whoever is called on the owner's side is greeted by their own name.
  const seller = chosen && !isAgent ? chosen
    : (firstOf(['SELLER', 'CO_OWNER']) ?? contacts.find((c) => c.role.isPrimary) ?? contacts[0]);
  const agent = chosen && isAgent ? chosen : firstOf(['LISTING_AGENT']);
  return {
    sellerName: contactFullName(seller?.contact),
    sellerFirstName: seller?.contact.firstName ?? '',
    agentName: contactFullName(agent?.contact),
    address: input.address,
    operatorName: input.operatorName,
  };
}
