/**
 * Loads the records the seller list projects from (D-092).
 *
 * Gathering only. The shaping lives in `domain/sellerList.ts` so it can be reasoned about and
 * tested without a database, and so it stays obvious that this is a view: nothing here writes,
 * and nothing here holds a seller that the contacts and roles do not already describe.
 */

import { repos } from '../storage/repositories/repos';
import { buildSellerRows, type SellerListRow } from '../domain/sellerList';

export async function loadSellerRows(): Promise<SellerListRow[]> {
  const [contacts, roles, properties] = await Promise.all([
    repos.contacts.getAll(),
    repos.propertyContactRoles.getAll(),
    repos.properties.getAll(),
  ]);
  return buildSellerRows({ contacts, roles, properties });
}
