/**
 * Deleting a property, and what that is allowed to take with it.
 *
 * The workspace already has Archive, and Archive is the right answer to almost every version
 * of "get this off my screen": the record stays, the history stays, and it comes back if the
 * lead does. This is for the other case — a record that should never have existed at all.
 * A duplicate import is the whole reason it exists: two rows for one house make the property
 * count wrong, the call list wrong, and the funnel wrong, and no amount of archiving makes a
 * duplicate stop being a second copy.
 *
 * **What it removes: everything that exists only because this property does.** The property,
 * the links to its contacts, its listing, comps, valuations, repair estimates, analysis runs,
 * recommendations, offers, calls, drafts, tasks, photos, documents, distress signals, lead
 * sources, transaction, deal-workspace state and its timeline. Several of those stores are
 * append-only and refuse ordinary deletion; they are purged here through the one sanctioned
 * bypass (`Repository.inTransaction().purge`), because the guard exists to stop history being
 * rewritten piece by piece, not to strand a conversation against an address that is gone.
 *
 * **What it never touches: history that belongs to somebody else.** A buyer's activity feed
 * and call log, an agent's activity feed and call log, and the import batch the property
 * arrived in are records ABOUT THE BUYER, THE AGENT and THE IMPORT. They happen to mention a
 * property. Deleting them would be deleting one party's history because of a decision about
 * another's, and the feed entries carry the address in their own text, so they still read
 * correctly after the property is gone.
 *
 * A shared contact is kept unless this property was its last link — the seller who owns four
 * houses is not deleted along with one of them.
 *
 * Irreversible, and deliberately not undoable. An undo would mean keeping the record, which is
 * what Archive already does. The protection is the inventory: the dialog states exactly what
 * is about to be destroyed, counted from the records themselves, before anything happens.
 */

import { repos, repositoryTransaction } from '../storage/repositories/repos';
import type { StoreName } from '../storage/indexeddb/db';
import type { Property } from '../domain/types';

/** The shape every owned store shares: an id, and the property it belongs to. */
type PropertyScopedRepository = {
  inTransaction(tx: IDBTransaction): {
    getAll(): Promise<{ id: string; propertyId?: string }[]>;
    purge(id: string): Promise<void>;
  };
};

/** Stores holding records that belong to one property and die with it. */
const OWNED_STORES: StoreName[] = [
  'properties', 'propertyContactRoles', 'listingRecords', 'comps', 'valuationInputs',
  'repairEstimates', 'analysisRuns', 'recommendedOffers', 'offerEvents',
  'strategyClassifications', 'callSessions', 'communicationDrafts', 'timelineEvents',
  'propertyLeadSources', 'followUpTasks', 'propertyPhotos', 'dealWorkspaceStates',
  'distressSignals', 'propertyDocuments', 'transactions', 'buyerPropertyRelationships',
  'realtorPropertyRelationships',
];

/** One line of the "this is what goes" list. */
export interface DeletionLine {
  key: string;
  label: string;
  count: number;
  /** True when losing this is losing business history rather than research. */
  history: boolean;
}

export interface DeletionPlan {
  propertyId: string;
  address: string;
  lines: DeletionLine[];
  /** Contacts that exist on no other property and go with it. */
  contactsRemoved: string[];
  /** Contacts kept because they are linked to other properties too. */
  contactsKept: string[];
  /**
   * True when the property carries work that was actually done — a completed call, an offer,
   * a signed contract, a committed buyer. Archive is the better answer then, and the dialog
   * says so instead of quietly treating a worked lead like a stray import.
   */
  carriesWork: boolean;
  /** Buyer and agent feed entries that mention this property and are deliberately kept. */
  relationshipHistoryKept: number;
}

/**
 * Count what a deletion would remove, without removing anything.
 *
 * Read from the records, never assumed: a dialog that says "this will delete 3 calls" and is
 * wrong is worse than one that says nothing, because it is the only thing standing between the
 * operator and an irreversible act.
 */
export async function describePropertyDeletion(propertyId: string): Promise<DeletionPlan> {
  // Only the stores the inventory actually counts. The delete itself sweeps every owned store
  // (`OWNED_STORES`); a research record the operator never sees does not need its own line in
  // a confirmation dialog, and reading it here would be work done to display nothing.
  const [
    property, roles, contacts, comps, runs, offers, calls, drafts, timeline, leadSources,
    tasks, photos, signals, documents, transactions, buyerLinks, buyerActivities,
    realtorActivities, buyerCalls, realtorCalls,
  ] = await Promise.all([
    repos.properties.get(propertyId),
    repos.propertyContactRoles.getAll(), repos.contacts.getAll(),
    repos.comps.getAll(), repos.analysisRuns.getAll(), repos.offerEvents.getAll(),
    repos.callSessions.getAll(), repos.communicationDrafts.getAll(),
    repos.timelineEvents.getAll(), repos.propertyLeadSources.getAll(),
    repos.followUpTasks.getAll(), repos.propertyPhotos.getAll(),
    repos.distressSignals.getAll(), repos.propertyDocuments.getAll(),
    repos.transactions.getAll(), repos.buyerPropertyRelationships.getAll(),
    repos.buyerActivities.getAll(), repos.realtorActivities.getAll(),
    repos.buyerCallSessions.getAll(), repos.realtorCallSessions.getAll(),
  ]);
  if (!property) throw new Error('That property no longer exists.');

  const mine = <T extends { propertyId?: string }>(rows: T[]) => rows.filter((r) => r.propertyId === propertyId);
  const myRoles = mine(roles);
  const completedCalls = mine(calls).filter((c) => c.status === 'COMPLETED');
  const myOffers = mine(offers);
  const myTransactions = mine(transactions);
  const committedBuyers = mine(buyerLinks).filter((b) => !!b.committedAt);
  const milestones = mine(timeline).filter((e) => e.metadata?.progressKind === 'contracts'
    || e.metadata?.progressKind === 'closings');

  const lines: DeletionLine[] = [
    { key: 'calls', label: 'completed call', count: completedCalls.length, history: true },
    { key: 'offers', label: 'recorded offer', count: myOffers.length, history: true },
    { key: 'milestones', label: 'contract or closing milestone', count: milestones.length, history: true },
    { key: 'transactions', label: 'contract record', count: myTransactions.length, history: true },
    { key: 'buyers', label: 'buyer on this deal', count: mine(buyerLinks).length, history: committedBuyers.length > 0 },
    { key: 'drafts', label: 'prepared email', count: mine(drafts).length, history: true },
    // Context, not a separate loss: every entry in it that means something — a call, an offer,
    // a milestone — is already its own line above. Marking the whole timeline as lost history
    // painted the clean case red, because even an untouched import has a "created" entry.
    { key: 'timeline', label: 'timeline entry', count: mine(timeline).length, history: false },
    { key: 'analysis', label: 'saved analysis run', count: mine(runs).length, history: false },
    { key: 'comps', label: 'comparable sale', count: mine(comps).length, history: false },
    { key: 'photos', label: 'photo', count: mine(photos).length, history: false },
    { key: 'documents', label: 'document', count: mine(documents).length, history: false },
    { key: 'tasks', label: 'follow-up task', count: mine(tasks).length, history: false },
    { key: 'signals', label: 'motivation signal', count: mine(signals).length, history: false },
    { key: 'leadSources', label: 'lead-source record', count: mine(leadSources).length, history: false },
    { key: 'contacts', label: 'contact link', count: myRoles.length, history: false },
  ].filter((l) => l.count > 0);

  // A contact goes only if this property was the last thing linking it to the workspace.
  const linkedContactIds = new Set(myRoles.map((r) => r.contactId));
  const elsewhere = new Set(
    roles.filter((r) => r.propertyId !== propertyId).map((r) => r.contactId),
  );
  const nameOf = (id: string) => {
    const c = contacts.find((x) => x.id === id);
    return c ? `${c.firstName} ${c.lastName}`.trim() || 'Unnamed contact' : '';
  };
  const contactsRemoved = [...linkedContactIds].filter((id) => !elsewhere.has(id)).map(nameOf).filter(Boolean);
  const contactsKept = [...linkedContactIds].filter((id) => elsewhere.has(id)).map(nameOf).filter(Boolean);

  const relationshipHistoryKept = mine(buyerActivities).length + mine(realtorActivities).length
    + mine(buyerCalls).length + mine(realtorCalls).length;

  return {
    propertyId,
    address: [property.address1, property.unit, property.city].filter(Boolean).join(', '),
    lines,
    contactsRemoved,
    contactsKept,
    carriesWork: completedCalls.length > 0 || myOffers.length > 0 || milestones.length > 0
      || committedBuyers.length > 0,
    relationshipHistoryKept,
  };
}

/**
 * Remove the property and everything that belonged to it, in one transaction.
 *
 * All-or-nothing because the failure this guards against is a half-deleted property: a house
 * gone from the list with its calls, offers and photos still in the database, counted by
 * nothing and reachable from nowhere. That is strictly worse than either outcome.
 */
export async function deleteProperty(propertyId: string): Promise<void> {
  const roles = await repos.propertyContactRoles.getAll();
  const myRoles = roles.filter((r) => r.propertyId === propertyId);
  const elsewhere = new Set(roles.filter((r) => r.propertyId !== propertyId).map((r) => r.contactId));
  const orphanedContacts = [...new Set(myRoles.map((r) => r.contactId))].filter((id) => !elsewhere.has(id));

  await repositoryTransaction([...OWNED_STORES, 'propertyDocumentFiles', 'contacts'], async (tx) => {
    const property = await repos.properties.inTransaction(tx).get(propertyId);
    if (!property) throw new Error('That property no longer exists.');

    // Document bodies are keyed by their document's id, so they are collected before the
    // documents that name them go.
    const documents = (await repos.propertyDocuments.inTransaction(tx).getAll())
      .filter((d) => d.propertyId === propertyId);
    const files = repos.propertyDocumentFiles.inTransaction(tx);
    for (const doc of documents) await files.purge(doc.id);

    // Every owned store is swept the same way, by the field they all share. A per-store list
    // of hand-written deletes is a list that silently stops covering a store somebody adds
    // later, which is exactly how an orphan gets made.
    for (const store of OWNED_STORES) {
      if (store === 'properties') continue;
      const scoped = (repos[store] as PropertyScopedRepository).inTransaction(tx);
      for (const row of await scoped.getAll()) {
        if (row.propertyId === propertyId) await scoped.purge(row.id);
      }
    }

    const contactRepo = repos.contacts.inTransaction(tx);
    for (const id of orphanedContacts) await contactRepo.purge(id);

    await repos.properties.inTransaction(tx).purge(propertyId);
  });
}

/** The address as the delete dialog should name it. */
export function deletionTitle(property: Property): string {
  return [property.address1, property.unit].filter(Boolean).join(' ') || 'this property';
}
