/**
 * The seller side of the relationship list (D-092).
 *
 * A projection over contacts and their property roles, not a new database. Sellers already
 * exist in this workspace — as Contacts carrying a `PropertyContactRole` — and the thing that
 * was missing was a way to see one person across every property they are attached to. Buried
 * in a property's Contacts tab, a seller who owns four houses reads as four unrelated
 * conversations, and the second call repeats the first.
 *
 * Nothing here is stored. A row is assembled per render from the contacts, roles and
 * properties that already exist, which is what keeps this a view rather than a second copy of
 * the truth that can drift from it.
 */

import type { Contact, ContactRole, Property, PropertyContactRole, Stage } from './types';

/** The roles that make someone a seller-side relationship rather than a professional one. */
export const SELLER_SIDE_ROLES: ContactRole[] = ['SELLER', 'CO_OWNER', 'LANDLORD'];

export interface SellerPropertyLink {
  propertyId: string;
  address: string;
  stage: Stage;
  role: ContactRole;
  archived: boolean;
}

export interface SellerListRow {
  contactId: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  doNotContact: boolean;
  /** Every property this person is attached to, seller-side. Never empty — that is the point. */
  properties: SellerPropertyLink[];
  /** How title is held, when the source said. An LLC or an estate changes who can sign. */
  ownershipType: string;
  /** Free-text haystack, pre-lowercased, matching the property list's search behaviour. */
  searchIndex: string;
}

export function contactDisplayName(c: Contact): string {
  const name = `${c.firstName} ${c.lastName}`.trim();
  return name || c.company.trim() || '(unnamed contact)';
}

export function buildSellerRows(input: {
  contacts: Contact[];
  roles: PropertyContactRole[];
  properties: Property[];
}): SellerListRow[] {
  const sellerRoles = new Set<string>(SELLER_SIDE_ROLES);
  const propertyById = new Map(input.properties.map((p) => [p.id, p]));
  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const byContact = new Map<string, SellerPropertyLink[]>();

  for (const role of input.roles) {
    if (!sellerRoles.has(role.role)) continue;
    const property = propertyById.get(role.propertyId);
    if (!property) continue;
    const links = byContact.get(role.contactId) ?? [];
    links.push({
      propertyId: property.id,
      address: property.address1 || '(no address)',
      stage: property.stage,
      role: role.role,
      archived: !!property.archived,
    });
    byContact.set(role.contactId, links);
  }

  const rows: SellerListRow[] = [];
  for (const [contactId, links] of byContact) {
    const contact = contactById.get(contactId);
    if (!contact) continue;
    const name = contactDisplayName(contact);
    const phone = contact.phones[0]?.number ?? '';
    const email = contact.emails[0]?.email ?? '';
    // Most-advanced-looking first is a guess; most recently touched is not knowable from a
    // role alone. Address order at least makes the list stable between renders.
    links.sort((a, b) => a.address.localeCompare(b.address));
    rows.push({
      contactId,
      name,
      company: contact.company,
      phone,
      email,
      doNotContact: contact.doNotContact,
      properties: links,
      ownershipType: contact.ownershipType ?? '',
      searchIndex: [name, contact.company, phone, email, ...links.map((l) => l.address)]
        .join(' ').toLowerCase(),
    });
  }

  // The people with the most at stake first: someone attached to four properties is a
  // relationship, someone attached to one is a lead.
  return rows.sort((a, b) =>
    b.properties.length - a.properties.length || a.name.localeCompare(b.name));
}

export function matchesSellerSearch(row: SellerListRow, search: string): boolean {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((t) => row.searchIndex.includes(t));
}
