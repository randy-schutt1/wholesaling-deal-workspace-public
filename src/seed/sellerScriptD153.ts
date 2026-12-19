// The direct-seller script exactly as it shipped from D-153 (2026-10-03) until D-154.
//
// Frozen, never edited: `domain/sellerScriptAdoption.addQualification` reads it to tell the
// owner's own titles, wording and moves from what the app shipped. Change the live seed in
// `seedScripts.ts`, never this file.

import type { ScriptSection } from '../domain/types';

/** Spread onto a line the app wrote and the owner has not reviewed (D-152). */
const PROPOSED = { wordingStatus: 'PROPOSED' } as const;

export const SELLER_SCRIPT_SECTIONS_D153: readonly ScriptSection[] = [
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
    // Why, why now, by when and what matters most sit together: they are one answer given in
    // pieces, and both paths lean on all four.
    id: 'seller_motivation', title: '4. Motivation — why sell, why now, what matters most',
    items: [
      { id: 's_why', type: 'LONG_TEXT', prompt: 'What\'s got you thinking about selling?' },
      { id: 's_why_now', type: 'LONG_TEXT', prompt: 'Why now rather than six months from now?' },
      { id: 's_timeframe', type: 'LONG_TEXT', prompt: 'If everything lined up, when would you want to be done and moved?' },
      { id: 's_certainty', type: 'SINGLE_SELECT', prompt: 'What matters more?', options: ['HIGHEST_PRICE', 'SPEED_AND_CERTAINTY', 'BOTH_UNSURE'] },
    ],
  },
  {
    // The facts of the house and its paperwork, asked once for both paths: condition and
    // repairs, who lives there, who decides, and what is owed as the seller states it.
    id: 'seller_condition', title: '5. Property — condition, occupancy, ownership, what is owed',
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
      // Occupancy also decides which rental questions the Seller Finance path shows.
      { id: 's_occupancy', type: 'SINGLE_SELECT', prompt: 'Is anyone living in the home now?', options: ['OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
      { id: 's_owners', type: 'LONG_TEXT', prompt: 'Is the home in your name? Anyone else on title or involved in the decision?' },
      { id: 's_authorization', type: 'LONG_TEXT', prompt: 'Would everyone involved be on board if the numbers worked?' },
      { id: 's_payoff', type: 'LONG_TEXT', prompt: 'Roughly what\'s still owed on it, if anything? Any other liens you know of? (Record as stated — do not verify on the call.)' },
      { id: 's_title_clues', type: 'LONG_TEXT', prompt: 'Any estate/probate, divorce, HOA, or code-violation situations we should be aware of?' },
    ],
  },

  // ---- Cash Offer path ------------------------------------------------------------------
  {
    id: 'seller_cash_price', path: 'CASH_OFFER', title: 'Cash Offer · 1. Price and why other offers did not work',
    items: [
      { id: 's_cash_l_flex', type: 'INFORMATION_ONLY', prompt: 'You mentioned the number you\'re hoping for. If we could buy it for cash, as-is, and close on your timeline, is there any room on that price?', ...PROPOSED },
      { id: 's_cash_flex', type: 'SINGLE_SELECT', prompt: 'How flexible is their price?', options: ['FIRM', 'SOME_ROOM', 'OPEN_TO_A_FAIR_OFFER', 'NOT_DISCUSSED'], ...PROPOSED },
      { id: 's_prior_offers', type: 'SINGLE_SELECT', prompt: 'Have you received other offers?', options: ['YES', 'NO', 'UNKNOWN'] },
      { id: 's_prior_detail', type: 'LONG_TEXT', prompt: 'What were they, and why didn\'t they work?', showWhen: { field: 's_prior_offers', operator: 'EQUALS', value: 'YES' } },
    ],
  },
  {
    id: 'seller_cash_proceeds', path: 'CASH_OFFER', title: 'Cash Offer · 2. Payoff and what they need to walk away with',
    items: [
      { id: 's_cash_l_proceeds', type: 'INFORMATION_ONLY', prompt: 'So I\'m working from the right numbers — besides what you mentioned is owed, is there anything else that would need to be paid off at closing? And how much would you need to walk away with?', ...PROPOSED },
      { id: 's_cash_obligations', type: 'LONG_TEXT', prompt: 'Other amounts to clear at closing, as they stated them (liens, back taxes, HOA, fines). Not verified.', ...PROPOSED },
      { id: 's_cash_net_needed', type: 'CURRENCY', prompt: 'Cash they say they need to walk away with (their figure)', ...PROPOSED },
      { id: 's_cash_net_why', type: 'LONG_TEXT', prompt: 'What that money is for (next home, moving, debts)', ...PROPOSED },
    ],
  },
  {
    id: 'seller_cash_closing', path: 'CASH_OFFER', title: 'Cash Offer · 3. Closing date, move-out and access',
    items: [
      { id: 's_cash_l_closing', type: 'INFORMATION_ONLY', prompt: 'If the numbers work, when would you want to close? Would you need any time after closing to move out?', ...PROPOSED },
      { id: 's_cash_close_by', type: 'TEXT', prompt: 'Closing date they would want', ...PROPOSED },
      { id: 's_cash_moveout', type: 'LONG_TEXT', prompt: 'Possession and move-out needs (time after closing, belongings left behind)', ...PROPOSED },
      { id: 's_cash_access_next', type: 'LONG_TEXT', prompt: 'Access for the next step — who lets us in, and when?', ...PROPOSED },
    ],
  },
  {
    id: 'seller_cash_proposal', path: 'CASH_OFFER', title: 'Cash Offer · 4. Preparing the cash proposal',
    items: [
      { id: 's_options', type: 'INFORMATION_ONLY', prompt: 'Explain truthfully what happens next: we review numbers, and if it fits we present a written cash offer. No pressure, no obligation, and no claims we cannot keep.' },
      { id: 's_cash_l_numbers', type: 'INFORMATION_ONLY', prompt: '(Before any number: their asking price, the calculated estimate on the Deal Workspace, and the number you propose are three different figures. A number said out loud is a verbal offer — record it on the Offers tab.)', ...PROPOSED },
      { id: 's_cash_proposal', type: 'SINGLE_SELECT', prompt: 'Where the proposal stands after this call', options: ['REVIEWING_NUMBERS_FIRST', 'VERBAL_NUMBER_GIVEN', 'WRITTEN_OFFER_TO_FOLLOW', 'NOT_DISCUSSED'], ...PROPOSED },
      { id: 's_cash_proposed', type: 'CURRENCY', prompt: 'The number you said out loud (then record it on the Offers tab)', showWhen: { field: 's_cash_proposal', operator: 'EQUALS', value: 'VERBAL_NUMBER_GIVEN' }, ...PROPOSED },
    ],
  },
  {
    id: 'seller_cash_response', path: 'CASH_OFFER', title: 'Cash Offer · 5. Their response',
    items: [
      { id: 's_cash_response', type: 'SINGLE_SELECT', prompt: 'How they responded', options: ['NO_NUMBER_GIVEN_YET', 'THINKING_IT_OVER', 'COUNTERED', 'SAID_YES_VERBALLY', 'DECLINED'], ...PROPOSED },
      { id: 's_cash_counter', type: 'CURRENCY', prompt: 'Their counter', showWhen: { field: 's_cash_response', operator: 'EQUALS', value: 'COUNTERED' }, ...PROPOSED },
      { id: 's_cash_response_words', type: 'LONG_TEXT', prompt: 'In their words', ...PROPOSED },
    ],
  },

  // ---- Seller Finance path --------------------------------------------------------------
  {
    id: 'seller_sf_interest', path: 'SELLER_FINANCE', title: 'Seller Finance · 1. Open to being paid over time?',
    items: [
      { id: 's_sf_l_intro', type: 'INFORMATION_ONLY', prompt: 'Some owners end up with a better price by letting the buyer pay them over time, instead of all in cash at closing. Is that something you\'d be open to talking about?', ...PROPOSED },
      // Opening this path is the CALLER's choice; this answer is the seller's.
      { id: 's_sf_interest', type: 'SINGLE_SELECT', prompt: 'Their interest in receiving payments', options: ['OPEN_TO_IT', 'UNSURE', 'DECLINED', 'NOT_DISCUSSED'], required: true, ...PROPOSED },
      { id: 's_sf_interest_why', type: 'LONG_TEXT', prompt: 'What makes them open to it, or not', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_debt', path: 'SELLER_FINANCE', title: 'Seller Finance · 2. What is owed on it',
    items: [
      { id: 's_sf_l_debt', type: 'INFORMATION_ONLY', prompt: 'Is the house paid off, or is there still a mortgage on it?', ...PROPOSED },
      { id: 's_sf_debt', type: 'SINGLE_SELECT', prompt: 'Debt, as they reported it', options: ['FREE_AND_CLEAR_REPORTED', 'MORTGAGE_OR_LIEN_REPORTED', 'UNKNOWN'], ...PROPOSED },
      { id: 's_sf_balance', type: 'CURRENCY', prompt: 'Balance they reported', showWhen: { field: 's_sf_debt', operator: 'EQUALS', value: 'MORTGAGE_OR_LIEN_REPORTED' }, ...PROPOSED },
      { id: 's_sf_payment', type: 'CURRENCY', prompt: 'Monthly payment they reported', showWhen: { field: 's_sf_debt', operator: 'EQUALS', value: 'MORTGAGE_OR_LIEN_REPORTED' }, ...PROPOSED },
      { id: 's_sf_l_debt_note', type: 'INFORMATION_ONLY', prompt: '(What they say is owed — even "nothing" — is their statement, not a title search.)', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_cash', path: 'SELLER_FINANCE', title: 'Seller Finance · 3. Cash they need at closing',
    items: [
      { id: 's_sf_l_cash', type: 'INFORMATION_ONLY', prompt: 'If you were paid over time, how much would you still need in hand at closing — and what is that for?', ...PROPOSED },
      // The seller's own number. Not what a buyer brings in total, and not our fee.
      { id: 's_sf_cash_needed', type: 'CURRENCY', prompt: 'Cash the seller needs at closing (their figure — not the buyer\'s total cash, not our fee)', ...PROPOSED },
      { id: 's_sf_cash_why', type: 'LONG_TEXT', prompt: 'What that cash is for', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_terms', path: 'SELLER_FINANCE', title: 'Seller Finance · 4. Terms they would want',
    items: [
      { id: 's_sf_l_terms', type: 'INFORMATION_ONLY', prompt: '(Record what THEY would want. These are not a proposal; a proposal you make goes on the Offers tab as a seller-finance structure.)', ...PROPOSED },
      { id: 's_sf_price', type: 'CURRENCY', prompt: 'Price they would want on terms', ...PROPOSED },
      { id: 's_sf_down', type: 'CURRENCY', prompt: 'Down payment they would want', ...PROPOSED },
      { id: 's_sf_monthly', type: 'CURRENCY', prompt: 'Monthly payment they would accept', ...PROPOSED },
      { id: 's_sf_rate', type: 'NUMBER', prompt: 'Interest rate they would want (%)', ...PROPOSED },
      { id: 's_sf_repayment', type: 'SINGLE_SELECT', prompt: 'Repayment type', options: ['AMORTIZING', 'INTEREST_ONLY', 'UNDECIDED'], ...PROPOSED },
      { id: 's_sf_amort_years', type: 'NUMBER', prompt: 'Amortization period (years)', showWhen: { field: 's_sf_repayment', operator: 'EQUALS', value: 'AMORTIZING' }, ...PROPOSED },
      { id: 's_sf_balloon', type: 'TEXT', prompt: 'Final payoff / balloon timeline, if discussed', ...PROPOSED },
      { id: 's_sf_proposal', type: 'SINGLE_SELECT', prompt: 'Did you propose terms on this call?', options: ['NO_THEIR_TERMS_ONLY', 'YES_PROPOSED_TERMS', 'NOT_DISCUSSED'], ...PROPOSED },
      { id: 's_sf_proposed_terms', type: 'LONG_TEXT', prompt: 'The terms you proposed (then record them on the Offers tab)', showWhen: { field: 's_sf_proposal', operator: 'EQUALS', value: 'YES_PROPOSED_TERMS' }, ...PROPOSED },
      // Named so it is not lost, and kept apart because nothing here prices it.
      { id: 's_sf_other_structure', type: 'LONG_TEXT', prompt: 'Subject-to or wrap mentioned? Note it here — it is a separate structure that needs its own review.', ...PROPOSED },
    ],
  },
  {
    // What the house earns, and what it could (owner, 2026-10-03, D-153): the rent it brings in
    // now and the rent it could bring in, kept as separate figures so they can be added up with
    // the terms later. Which questions apply follows the occupancy answered in Property: a lease's
    // rent is income now, a vacant house's rent is an estimate, an owner's home has only a
    // projection. Every figure is the seller's statement — nothing here is verified.
    id: 'seller_sf_income', path: 'SELLER_FINANCE', title: 'Seller Finance · 5. Rental income — now and potential',
    items: [
      { id: 's_sf_l_income', type: 'INFORMATION_ONLY', prompt: 'Is it rented out right now — and if so, what does it rent for? And if it were rented out today, what do you think it would bring in each month?', ...PROPOSED },
      { id: 's_sf_l_occupancy', type: 'INFORMATION_ONLY', prompt: '(Answer "Is anyone living in the home now?" in Property to see the rent questions that fit.)', showWhen: { field: 's_occupancy', operator: 'IN', value: ['', 'UNKNOWN'] }, ...PROPOSED },
      // Now: what it earns today.
      { id: 's_sf_rent_current', type: 'CURRENCY', prompt: 'Current monthly rent (as they state it)', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_lease_type', type: 'SINGLE_SELECT', prompt: 'Lease type', options: ['ANNUAL_OR_FIXED_LEASE', 'MONTH_TO_MONTH', 'NO_WRITTEN_LEASE', 'UNKNOWN'], showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_lease_end', type: 'TEXT', prompt: 'When the lease ends', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_pay_history', type: 'SINGLE_SELECT', prompt: 'How the tenant pays', options: ['ON_TIME', 'SOMETIMES_LATE', 'BEHIND', 'UNKNOWN'], showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_deposit', type: 'CURRENCY', prompt: 'Security deposit held', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_tenant_docs', type: 'LONG_TEXT', prompt: 'Could they share the lease and rent ledger?', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' }, ...PROPOSED },
      // Potential: what it could earn. One figure per occupancy, so one is ever on screen.
      { id: 's_sf_rent_market', type: 'CURRENCY', prompt: 'What it could rent for at today\'s rents (their estimate)', showWhen: { field: 's_occupancy', operator: 'IN', value: ['TENANT_OCCUPIED', '', 'UNKNOWN'] }, ...PROPOSED },
      { id: 's_sf_rent_estimate', type: 'CURRENCY', prompt: 'Rent they think it would get (an estimate)', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'VACANT' }, ...PROPOSED },
      { id: 's_sf_rent_evidence', type: 'LONG_TEXT', prompt: 'Where that rent comes from, and what it needs before a tenant could move in', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'VACANT' }, ...PROPOSED },
      { id: 's_sf_rent_projected', type: 'CURRENCY', prompt: 'Rent it might get after they move out (a projection, not current income)', showWhen: { field: 's_occupancy', operator: 'EQUALS', value: 'OWNER_OCCUPIED' }, ...PROPOSED },
      { id: 's_sf_rent_basis', type: 'LONG_TEXT', prompt: 'Where that potential rent comes from (rentals nearby, a property manager, an online rent estimate)', showWhen: { field: 's_occupancy', operator: 'NOT_EQUALS', value: 'VACANT' }, ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_rent', path: 'SELLER_FINANCE', title: 'Seller Finance · 6. Running costs',
    items: [
      { id: 's_sf_taxes', type: 'CURRENCY', prompt: 'Annual property taxes (as they state them)', ...PROPOSED },
      { id: 's_sf_insurance', type: 'CURRENCY', prompt: 'Annual insurance (as they state it)', ...PROPOSED },
      { id: 's_sf_hoa', type: 'CURRENCY', prompt: 'HOA dues per month, if any', ...PROPOSED },
      { id: 's_sf_expenses', type: 'LONG_TEXT', prompt: 'Other running costs, and documents to ask for', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_decision', path: 'SELLER_FINANCE', title: 'Seller Finance · 7. Where they landed',
    items: [
      { id: 's_sf_l_next', type: 'INFORMATION_ONLY', prompt: 'Explain truthfully what happens next: we review the numbers, and if terms could work we come back with them in writing. Nothing is agreed until it is in writing.', ...PROPOSED },
      { id: 's_sf_decision', type: 'SINGLE_SELECT', prompt: 'Where they landed on seller finance', options: ['INTERESTED', 'UNSURE', 'DECLINED'], ...PROPOSED },
      { id: 's_sf_missing', type: 'LONG_TEXT', prompt: 'Information or documents still missing', ...PROPOSED },
    ],
  },

  // ---- Shared close ---------------------------------------------------------------------
  {
    id: 'seller_next', title: '6. Next step and follow-up',
    items: [
      { id: 's_next_step', type: 'LONG_TEXT', prompt: 'Agreed next step and timing.', required: true },
      { id: 's_l_followup', type: 'INFORMATION_ONLY', prompt: '(Set the callback when you end the call — the next action there is what creates the follow-up.)', ...PROPOSED },
    ],
  },
  {
    id: 'seller_contact', title: '7. Contact details',
    items: [
      // At the close rather than in the opening: asking for an address book entry before
      // knowing whether they are still selling is a form, not a call.
      { id: 's_email', type: 'EMAIL', prompt: 'What\'s the best email to send things to?', fieldBinding: 'contact.email' },
      { id: 's_phone', type: 'PHONE', prompt: 'Best phone number to reach you on?', fieldBinding: 'contact.phone' },
    ],
  },
];
