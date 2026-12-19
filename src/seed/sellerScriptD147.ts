// The direct-seller script exactly as it shipped from D-147 (2026-09-19) until D-152.
//
// Frozen, never edited: it is how `domain/sellerScriptAdoption` recognises what a workspace
// holds. A title still equal to one here was never touched by the owner and may be renumbered;
// an item id listed here but missing from a workspace's script was deleted by the owner and
// stays deleted. Change the live seed in `seedScripts.ts`, never this file.

import type { ScriptSection } from '../domain/types';

export const SELLER_SCRIPT_SECTIONS_D147: readonly ScriptSection[] = [
  {
    id: 'seller_intro', title: '1. Introduction',
    items: [
      { id: 's_l_intro', type: 'INFORMATION_ONLY', prompt: 'Hi. Is this {seller name}?' },
      { id: 's_reached', type: 'BOOLEAN', prompt: 'Reached the owner / decision maker?', required: true },
      // Confirmed against the SELLER contact rather than re-keyed: the name came in on the
      // lead, and the only reason to type here is that the list was wrong — which is written
      // back to the contact so the two never quietly disagree.
      { id: 's_seller_name', type: 'TEXT', prompt: 'Seller name (as confirmed on the call)' },
      { id: 's_callback', type: 'DATETIME', prompt: 'Better time to call back', showWhen: { field: 's_reached', operator: 'EQUALS', value: 'false' } },
    ],
  },
  {
    id: 'seller_confirm_sell', title: '2. Confirm sell',
    items: [
      { id: 's_l_confirm', type: 'INFORMATION_ONLY', prompt: 'Hi {seller first name}. My name is {your name}. I\'m calling about your property on {address}. You filled out a form on our website stating you were looking to sell your property.' },
      { id: 's_l_ack', type: 'INFORMATION_ONLY', prompt: '(Acknowledge — let them respond, and say something back to what they said, before moving on.)' },
      { id: 's_l_still_selling', type: 'INFORMATION_ONLY', prompt: 'Are you still looking to sell that property?' },
      { id: 's_still_selling', type: 'SINGLE_SELECT', prompt: 'Still looking to sell?', options: ['YES', 'MAYBE', 'NO', 'UNKNOWN'], required: true },
      // A no here is the end of this call, not the end of the lead: what changed, and when
      // it is worth asking again, is the only thing worth recording before hanging up.
      { id: 's_not_selling', type: 'LONG_TEXT', prompt: 'What changed, and would they revisit it later?', showWhen: { field: 's_still_selling', operator: 'EQUALS', value: 'NO' } },
    ],
  },
  {
    id: 'seller_confirm_price', title: '3. Confirm price',
    items: [
      { id: 's_l_price', type: 'INFORMATION_ONLY', prompt: 'How much are you looking to get for it?' },
      // Asked before anything is quoted, and recorded as their number — not an agreed price.
      { id: 's_price', type: 'CURRENCY', prompt: 'What they are looking to get' },
      { id: 's_price_basis', type: 'LONG_TEXT', prompt: 'Where did that number come from? (Zestimate, an agent, a neighbour\'s sale, what they owe)' },
    ],
  },
  {
    id: 'seller_contact', title: '4. Contact details',
    items: [
      // Kept early in the call but below the two qualifying questions: asking for an address
      // book entry before knowing whether they are still selling is a form, not a call.
      { id: 's_email', type: 'EMAIL', prompt: 'What\'s the best email to send things to?', fieldBinding: 'contact.email' },
      { id: 's_phone', type: 'PHONE', prompt: 'Best phone number to reach you on?', fieldBinding: 'contact.phone' },
    ],
  },
  {
    id: 'seller_motivation', title: '5. Qualify motivation — why sell, why now',
    items: [
      { id: 's_why', type: 'LONG_TEXT', prompt: 'What\'s got you thinking about selling?' },
      { id: 's_why_now', type: 'LONG_TEXT', prompt: 'Why now rather than six months from now?' },
    ],
  },
  {
    id: 'seller_condition', title: '6. Property condition — systems, updates, damage, repairs, access',
    items: [
      { id: 's_condition', type: 'CONDITION_RATING', prompt: 'How would you rate the overall condition (1–5)?', options: ['1', '2', '3', '4', '5'] },
      { id: 's_systems', type: 'LONG_TEXT', prompt: 'Age/condition of roof, HVAC, water heater, plumbing, electrical?' },
      // Each of these ticks the matching box in Upgrade Needs after the caller confirms it at
      // the end of the call, which moves the recommended repair rate and therefore the MAO.
      // Asked as plain yes/no questions because that is how the answer arrives on a phone call.
      { id: 's_upg_roof', type: 'BOOLEAN', prompt: 'Does the roof need work or replacing?', fieldBinding: 'property.upgradeNeed.roof' },
      { id: 's_upg_hvac', type: 'BOOLEAN', prompt: 'Any problem with the air conditioning or heating?', fieldBinding: 'property.upgradeNeed.hvac' },
      { id: 's_upg_kitchen', type: 'BOOLEAN', prompt: 'Does the kitchen need updating?', fieldBinding: 'property.upgradeNeed.kitchen' },
      { id: 's_upg_plumbing', type: 'BOOLEAN', prompt: 'Any plumbing issues — leaks, old pipes, water pressure?', fieldBinding: 'property.upgradeNeed.plumbing' },
      { id: 's_upg_electrical', type: 'BOOLEAN', prompt: 'Any electrical issues, or an old panel?', fieldBinding: 'property.upgradeNeed.electrical' },
      { id: 's_upg_foundation', type: 'BOOLEAN', prompt: 'Any cracking, settling, or foundation concerns?', fieldBinding: 'property.upgradeNeed.foundation' },
      { id: 's_upg_mold', type: 'BOOLEAN', prompt: 'Any water intrusion or mold you know of?', fieldBinding: 'property.upgradeNeed.mold' },
      { id: 's_upg_windows', type: 'BOOLEAN', prompt: 'Are the windows impact-rated, or original?', options: [], fieldBinding: 'property.upgradeNeed.impact_windows' },
      { id: 's_repairs', type: 'LONG_TEXT', prompt: 'If you were staying, what would you fix first?' },
      { id: 's_sqft', type: 'NUMBER', prompt: 'About how many square feet is the home?', fieldBinding: 'property.sqft' },
      { id: 's_access', type: 'LONG_TEXT', prompt: 'Would you be open to a walkthrough or photos?' },
    ],
  },
  {
    id: 'seller_timeframe', title: '7. Timeline — certainty and closing timing',
    items: [
      { id: 's_timeframe', type: 'LONG_TEXT', prompt: 'If everything lined up, when would you want to be done and moved?' },
      { id: 's_certainty', type: 'SINGLE_SELECT', prompt: 'What matters more?', options: ['HIGHEST_PRICE', 'SPEED_AND_CERTAINTY', 'BOTH_UNSURE'] },
    ],
  },
  {
    id: 'seller_price', title: '8. Price — prior offers and terms',
    items: [
      { id: 's_prior_offers', type: 'SINGLE_SELECT', prompt: 'Have you received other offers?', options: ['YES', 'NO', 'UNKNOWN'] },
      { id: 's_prior_detail', type: 'LONG_TEXT', prompt: 'What were they, and why didn\'t they work?', showWhen: { field: 's_prior_offers', operator: 'EQUALS', value: 'YES' } },
    ],
  },
  {
    id: 'seller_authority', title: '9. Decision makers — ownership, co-owners, authority',
    items: [
      { id: 's_owners', type: 'LONG_TEXT', prompt: 'Is the home in your name? Anyone else on title or involved in the decision?' },
      { id: 's_authorization', type: 'LONG_TEXT', prompt: 'Would everyone involved be on board if the numbers worked?' },
    ],
  },
  {
    id: 'seller_title', title: '10. Mortgage / equity — occupancy, payoff and liens as stated, title clues',
    items: [
      { id: 's_occupancy', type: 'SINGLE_SELECT', prompt: 'Is anyone living in the home now?', options: ['OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
      { id: 's_payoff', type: 'LONG_TEXT', prompt: 'Roughly what\'s still owed on it, if anything? Any other liens you know of? (Record as stated — do not verify on the call.)' },
      { id: 's_title_clues', type: 'LONG_TEXT', prompt: 'Any estate/probate, divorce, HOA, or code-violation situations we should be aware of?' },
    ],
  },
  {
    id: 'seller_next', title: '11. Next step — options and a truthful agreement',
    items: [
      { id: 's_options', type: 'INFORMATION_ONLY', prompt: 'Explain truthfully what happens next: we review numbers, and if it fits we present a written cash offer. No pressure, no obligation, and no claims we cannot keep.' },
      { id: 's_next_step', type: 'LONG_TEXT', prompt: 'Agreed next step and timing.', required: true },
    ],
  },
];
