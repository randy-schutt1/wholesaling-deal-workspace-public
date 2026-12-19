// Seed script content — spec §8.3 required sections. Wording is DRAFT pending owner and
// local professional review (decision D-004). Fictional; no unapproved sales claims.

import type { ScriptSection } from '../domain/types';

export const AGENT_SCRIPT_SECTIONS: ScriptSection[] = [
  {
    id: 'agent_permission', title: '1. Permission and identity',
    items: [
      { id: 'a_identity', type: 'INFORMATION_ONLY', prompt: 'Hi, this is {your name}. I\'m an investor calling about your listing — did I catch you at an OK time for two quick minutes?' },
      { id: 'a_ok_time', type: 'BOOLEAN', prompt: 'OK to talk now?' },
      { id: 'a_callback', type: 'DATETIME', prompt: 'If not — when is a better time to call back?', showWhen: { field: 'a_ok_time', operator: 'EQUALS', value: 'false' } },
    ],
  },
  {
    id: 'agent_confirmation', title: '2. Property / listing confirmation',
    items: [
      { id: 'a_confirm_addr', type: 'BOOLEAN', prompt: 'Confirm we\'re talking about the right property (read address back).', required: true },
      { id: 'a_active', type: 'SINGLE_SELECT', prompt: 'Is the listing still active and available?', options: ['ACTIVE', 'PENDING', 'WITHDRAWN', 'SOLD', 'UNKNOWN'] },
    ],
  },
  {
    id: 'agent_availability', title: '3. Availability, offers, DOM, price changes',
    items: [
      { id: 'has_other_offers', type: 'SINGLE_SELECT', prompt: 'Have any offers been received?', options: ['YES', 'NO', 'UNKNOWN'], fieldBinding: 'conversation.hasOtherOffers' },
      { id: 'offer_context', type: 'LONG_TEXT', prompt: 'What can you share about timing, terms, or the seller\'s decision process?', showWhen: { field: 'has_other_offers', operator: 'EQUALS', value: 'YES' } },
      { id: 'a_dom', type: 'NUMBER', prompt: 'How long has it been on the market (days)?' },
      { id: 'a_price_changes', type: 'LONG_TEXT', prompt: 'Any price changes since listing? What and when?' },
    ],
  },
  {
    id: 'agent_motivation', title: '4. Seller motivation and timeframe (as reported by the agent)',
    items: [
      { id: 'a_motivation', type: 'LONG_TEXT', prompt: 'What\'s prompting the sale, as far as you can share?' },
      { id: 'a_timeframe', type: 'LONG_TEXT', prompt: 'What timeframe is the seller hoping for? Is speed or certainty more important than price?' },
    ],
  },
  {
    id: 'agent_occupancy', title: '5. Occupancy and authority/decision-maker clues',
    items: [
      { id: 'a_occupancy', type: 'SINGLE_SELECT', prompt: 'Is the property owner-occupied, tenant-occupied, or vacant?', options: ['OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
      { id: 'a_decision', type: 'LONG_TEXT', prompt: 'Who makes the decision? Any co-owners, estate, or court involvement you can mention?' },
    ],
  },
  {
    id: 'agent_condition', title: '6. Property condition and known repairs',
    items: [
      { id: 'a_condition', type: 'CONDITION_RATING', prompt: 'Overall condition (1 = full rehab, 5 = move-in ready)?', options: ['1', '2', '3', '4', '5'] },
      { id: 'a_repairs', type: 'LONG_TEXT', prompt: 'What known repairs or issues should a cash buyer expect (roof, HVAC, plumbing, electrical, foundation)?' },
      { id: 'a_sqft', type: 'NUMBER', prompt: 'Can you confirm the approximate square footage?', fieldBinding: 'property.sqft' },
    ],
  },
  {
    id: 'agent_price', title: '7. Asking price, seller expectation, counters, terms',
    items: [
      { id: 'a_asking', type: 'CURRENCY', prompt: 'Confirm current asking price.', fieldBinding: 'property.askingPrice' },
      { id: 'a_flexibility', type: 'LONG_TEXT', prompt: 'How firm is the seller? Would they entertain a cash offer below list for speed and certainty?' },
      { id: 'a_terms', type: 'LONG_TEXT', prompt: 'Any terms that matter more than price (closing date, leaseback, as-is)?' },
    ],
  },
  {
    id: 'agent_agency', title: '8. Agency/representation and brokerage approval/disclosure',
    items: [
      { id: 'a_representation', type: 'LONG_TEXT', prompt: 'Note representation status neutrally: who represents whom, buyer-side participation, broker approval, required disclosures. (Record facts only — do not propose compensation arrangements.)' },
    ],
  },
  {
    id: 'agent_next', title: '9. Access, documents, and next step',
    items: [
      { id: 'a_access', type: 'LONG_TEXT', prompt: 'How is access handled for a walkthrough or inspection?' },
      { id: 'a_docs', type: 'LONG_TEXT', prompt: 'Any documents available (disclosures, inspection reports, survey)?' },
      { id: 'a_next_step', type: 'LONG_TEXT', prompt: 'Agree a truthful next step and timing.', required: true },
    ],
  },
];

/** Spread onto a line the app wrote and the owner has not reviewed (D-152). */
const PROPOSED = { wordingStatus: 'PROPOSED' } as const;

/**
 * The direct-seller call — opening revised by the owner 2026-09-19 (D-147), split into a shared
 * opening and two conversation paths 2026-10-03 (D-152).
 *
 * These leads arrive from a PPL provider, which carries the owner's name and the property they
 * filled the form out about. So the call does not open by introducing an investor to a
 * stranger: it opens by checking we have the right person, names the form they filled in,
 * and asks the two questions that decide whether the rest of the script is worth reading —
 * are you still selling, and what do you want for it.
 *
 * The shape (owner, 2026-10-03): five shared sections in a fixed order — Intro, Confirm sell,
 * Confirm price, Motivation, Property — then the caller chooses Cash Offer or Seller Finance,
 * then a shared close (next step, contact details). A section with `path` is shown only while
 * that path is open; everything the two paths both need (timing, condition, occupancy, who is
 * on title, what is owed) is asked once, in the shared part, so neither path asks it again.
 * Contact details moved from section 4 to the close so they no longer interrupt the opening.
 *
 * Every pre-D-152 item keeps its id and its words; the paths' new lines carry
 * `wordingStatus: 'PROPOSED'` until the owner rewords or approves them. D-153 gave Seller
 * Finance its own rental-income section (current and potential rent), ahead of running costs.
 *
 * D-154 (owner, 2026-10-03) moved qualification to the front: what is owed is asked right under the
 * price, once, as a structured answer (it replaced Seller Finance's own debt section, so the two
 * can never disagree); occupancy moved up into Motivation; and the seller's cash-or-monthly
 * preference sits last before the paths. `domain/sellerQualification` reads those answers to say
 * which path to lead with and whether Seller Finance is available under the owner's rule — any
 * debt the seller will not pay off before closing rules it out. The `{your name}` the opening
 * reads is the caller's account name (`domain/callerName`), never a placeholder like "Owner".
 *
 * `{seller name}`, `{seller first name}`, `{address}` and `{your name}` are filled in from
 * the record while the drawer renders the line — from the SELLER contact, the property
 * address, and the current operator. A token with nothing behind it stays on screen as a token, so the caller can see
 * it is theirs to fill rather than reading a blank out loud.
 *
 * Wording is DRAFT pending owner and local professional review (decision D-004).
 */
export const SELLER_SCRIPT_SECTIONS: ScriptSection[] = [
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
    // Price, then straight away what is owed (owner, 2026-10-03, D-154): the debt answer decides
    // whether Seller Finance is on the table at all, so it is asked while the price is still
    // being talked about, once, for both paths.
    id: 'seller_confirm_price', title: '3. Confirm price and what is owed',
    items: [
      { id: 's_l_price', type: 'INFORMATION_ONLY', prompt: 'How much are you looking to get for it?' },
      // Asked before anything is quoted, and recorded as their number — not an agreed price.
      // The drawer shows the asking price already on the property beside it, as a reference to
      // confirm; the property takes this answer only when the call is completed and confirmed.
      { id: 's_price', type: 'CURRENCY', prompt: 'What they are looking to get', fieldBinding: 'property.askingPrice' },
      { id: 's_price_basis', type: 'LONG_TEXT', prompt: 'Where did that number come from? (Zestimate, an agent, a neighbour\'s sale, what they owe)' },
      { id: 's_l_owe', type: 'INFORMATION_ONLY', prompt: 'Do you owe anything on the property — a mortgage, back taxes, a lien, anything like that?', ...PROPOSED },
      { id: 's_owes', type: 'SINGLE_SELECT', prompt: 'Do they owe anything on it?', options: ['FREE_AND_CLEAR', 'OWES_SOMETHING', 'UNSURE'], ...PROPOSED },
      { id: 's_debt_kinds', type: 'MULTI_SELECT', prompt: 'What is still owed — a mortgage, taxes, liens, or something else?', options: ['MORTGAGE', 'BACK_TAXES', 'LIEN', 'HOA_OR_CODE_FINES', 'OTHER'], showWhen: { field: 's_owes', operator: 'EQUALS', value: 'OWES_SOMETHING' }, ...PROPOSED },
      // Blank is "they did not say", never $0.
      { id: 's_debt_balance', type: 'CURRENCY', prompt: 'Roughly how much is owed in total (their figure — leave blank if they do not know)', showWhen: { field: 's_owes', operator: 'EQUALS', value: 'OWES_SOMETHING' }, ...PROPOSED },
      { id: 's_loan_type', type: 'SINGLE_SELECT', prompt: 'What kind of mortgage is it?', options: ['FHA', 'CONVENTIONAL', 'VA', 'OTHER', 'UNKNOWN'], showWhen: { field: 's_debt_kinds', operator: 'IN', value: ['MORTGAGE'] }, ...PROPOSED },
      { id: 's_debt_payment', type: 'CURRENCY', prompt: 'Monthly mortgage payment they reported (optional)', showWhen: { field: 's_debt_kinds', operator: 'IN', value: ['MORTGAGE'] }, ...PROPOSED },
      // The owner's rule for Seller Finance: whatever the seller will not pay off before closing
      // rules it out. Most will not pay off a mortgage; a small tax bill or lien often will be.
      { id: 's_l_payoff', type: 'INFORMATION_ONLY', prompt: 'Is that something you\'d be able to pay off before closing?', showWhen: { field: 's_owes', operator: 'EQUALS', value: 'OWES_SOMETHING' }, ...PROPOSED },
      { id: 's_debt_payoff', type: 'SINGLE_SELECT', prompt: 'Would they pay it off before closing?', options: ['YES_ALL_OF_IT', 'ONLY_PART_OF_IT', 'NO', 'UNSURE'], showWhen: { field: 's_owes', operator: 'EQUALS', value: 'OWES_SOMETHING' }, ...PROPOSED },
      { id: 's_payoff', type: 'LONG_TEXT', prompt: 'Roughly what\'s still owed on it, if anything? Any other liens you know of? (Record as stated — do not verify on the call.)' },
    ],
  },
  {
    // Why, why now, by when and what matters most sit together: they are one answer given in
    // pieces, and both paths lean on all four.
    // Occupancy joined them in D-154: it is one of the quick facts that decide which path to
    // lead with, so it is asked early rather than among the repair questions.
    id: 'seller_motivation', title: '4. Motivation — why sell, why now, who lives there',
    items: [
      { id: 's_why', type: 'LONG_TEXT', prompt: 'What\'s got you thinking about selling?' },
      { id: 's_why_now', type: 'LONG_TEXT', prompt: 'Why now rather than six months from now?' },
      { id: 's_timeframe', type: 'LONG_TEXT', prompt: 'If everything lined up, when would you want to be done and moved?' },
      { id: 's_certainty', type: 'SINGLE_SELECT', prompt: 'What matters more?', options: ['HIGHEST_PRICE', 'SPEED_AND_CERTAINTY', 'BOTH_UNSURE'] },
      // Occupancy also decides which rental questions the Seller Finance path shows.
      { id: 's_occupancy', type: 'SINGLE_SELECT', prompt: 'Is anyone living in the home now?', options: ['OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
    ],
  },
  {
    // The facts of the house and its paperwork, asked once for both paths: condition and
    // repairs, and who decides. Supporting detail — none of it has to be finished before a path
    // is opened.
    id: 'seller_condition', title: '5. Property — condition and ownership',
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
      { id: 's_owners', type: 'LONG_TEXT', prompt: 'Is the home in your name? Anyone else on title or involved in the decision?' },
      { id: 's_authorization', type: 'LONG_TEXT', prompt: 'Would everyone involved be on board if the numbers worked?' },
      { id: 's_title_clues', type: 'LONG_TEXT', prompt: 'Any estate/probate, divorce, HOA, or code-violation situations we should be aware of?' },
    ],
  },
  {
    // The seller's own answer, asked last before the paths (D-154). The drawer suggests which path
    // to lead with from it, from what is owed and from occupancy; the caller still opens one.
    id: 'seller_preference', title: '6. Cash or monthly payments?',
    items: [
      { id: 's_l_pref', type: 'INFORMATION_ONLY', prompt: 'Were you looking for a cash lump sum, or would you consider monthly payments?', ...PROPOSED },
      { id: 's_pay_pref', type: 'SINGLE_SELECT', prompt: 'What they would prefer', options: ['CASH_LUMP_SUM', 'MONTHLY_PAYMENTS', 'EITHER', 'UNSURE'], ...PROPOSED },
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
    id: 'seller_sf_cash', path: 'SELLER_FINANCE', title: 'Seller Finance · 2. Cash they need at closing',
    items: [
      { id: 's_sf_l_cash', type: 'INFORMATION_ONLY', prompt: 'If you were paid over time, how much would you still need in hand at closing — and what is that for?', ...PROPOSED },
      // The seller's own number. Not what a buyer brings in total, and not our fee.
      { id: 's_sf_cash_needed', type: 'CURRENCY', prompt: 'Cash the seller needs at closing (their figure — not the buyer\'s total cash, not our fee)', ...PROPOSED },
      { id: 's_sf_cash_why', type: 'LONG_TEXT', prompt: 'What that cash is for', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_terms', path: 'SELLER_FINANCE', title: 'Seller Finance · 3. Terms they would want',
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
    // the terms later. Which questions apply follows the occupancy answered in Motivation: a lease's
    // rent is income now, a vacant house's rent is an estimate, an owner's home has only a
    // projection. Every figure is the seller's statement — nothing here is verified.
    id: 'seller_sf_income', path: 'SELLER_FINANCE', title: 'Seller Finance · 4. Rental income — now and potential',
    items: [
      { id: 's_sf_l_income', type: 'INFORMATION_ONLY', prompt: 'Is it rented out right now — and if so, what does it rent for? And if it were rented out today, what do you think it would bring in each month?', ...PROPOSED },
      { id: 's_sf_l_occupancy', type: 'INFORMATION_ONLY', prompt: '(Answer "Is anyone living in the home now?" in Motivation to see the rent questions that fit.)', showWhen: { field: 's_occupancy', operator: 'IN', value: ['', 'UNKNOWN'] }, ...PROPOSED },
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
    id: 'seller_sf_rent', path: 'SELLER_FINANCE', title: 'Seller Finance · 5. Running costs',
    items: [
      { id: 's_sf_taxes', type: 'CURRENCY', prompt: 'Annual property taxes (as they state them)', ...PROPOSED },
      { id: 's_sf_insurance', type: 'CURRENCY', prompt: 'Annual insurance (as they state it)', ...PROPOSED },
      { id: 's_sf_hoa', type: 'CURRENCY', prompt: 'HOA dues per month, if any', ...PROPOSED },
      { id: 's_sf_expenses', type: 'LONG_TEXT', prompt: 'Other running costs, and documents to ask for', ...PROPOSED },
    ],
  },
  {
    id: 'seller_sf_decision', path: 'SELLER_FINANCE', title: 'Seller Finance · 6. Where they landed',
    items: [
      { id: 's_sf_l_next', type: 'INFORMATION_ONLY', prompt: 'Explain truthfully what happens next: we review the numbers, and if terms could work we come back with them in writing. Nothing is agreed until it is in writing.', ...PROPOSED },
      { id: 's_sf_decision', type: 'SINGLE_SELECT', prompt: 'Where they landed on seller finance', options: ['INTERESTED', 'UNSURE', 'DECLINED'], ...PROPOSED },
      { id: 's_sf_missing', type: 'LONG_TEXT', prompt: 'Information or documents still missing', ...PROPOSED },
    ],
  },

  // ---- Shared close ---------------------------------------------------------------------
  {
    id: 'seller_next', title: '7. Next step and follow-up',
    items: [
      { id: 's_next_step', type: 'LONG_TEXT', prompt: 'Agreed next step and timing.', required: true },
      { id: 's_l_followup', type: 'INFORMATION_ONLY', prompt: '(Set the callback when you end the call — the next action there is what creates the follow-up.)', ...PROPOSED },
    ],
  },
  {
    id: 'seller_contact', title: '8. Contact details',
    items: [
      // At the close rather than in the opening: asking for an address book entry before
      // knowing whether they are still selling is a form, not a call.
      { id: 's_email', type: 'EMAIL', prompt: 'What\'s the best email to send things to?', fieldBinding: 'contact.email' },
      { id: 's_phone', type: 'PHONE', prompt: 'Best phone number to reach you on?', fieldBinding: 'contact.phone' },
    ],
  },
];

/**
 * The seller-script answer that is also a record elsewhere.
 *
 * Same arrangement as `AGENT_NAME_ITEM_ID`: the drawer renders this item against the SELLER
 * contact on the property, so the operator confirms the name the lead arrived with in one
 * click and only types when the list was wrong — and that correction is written back.
 */
export const SELLER_NAME_ITEM_ID = 's_seller_name';

export const OBJECTION_SECTIONS: ScriptSection[] = [
  {
    id: 'objections', title: 'Common objections — approved responses',
    items: [
      { id: 'o_lowball', type: 'INFORMATION_ONLY', prompt: '"Your offer is too low" → "I understand. Our number reflects buying as-is for cash with a fast, certain close and no repairs, commissions, or showings. If price is the priority, listing retail may genuinely be your better path."' },
      { id: 'o_think', type: 'INFORMATION_ONLY', prompt: '"I need to think about it" → "Of course. What part would you want to think through — the number, the timing, or something else? I\'d rather answer it now than leave you guessing."' },
      { id: 'o_agent', type: 'INFORMATION_ONLY', prompt: '"I want to talk to an agent" → "That\'s a fair option and I\'ll never talk you out of advice. An agent lists it for top dollar over time; we buy as-is for certainty. Different tools for different needs."' },
      { id: 'o_notes', type: 'LONG_TEXT', prompt: 'Objection heard and response used (log for review):' },
    ],
  },
];

export const OFFER_PRESENTATION_SECTIONS: ScriptSection[] = [
  {
    id: 'present', title: 'Offer presentation structure',
    items: [
      { id: 'p_recap', type: 'INFORMATION_ONLY', prompt: '1. Recap what they told you (motivation, condition, timeframe) and confirm nothing changed.' },
      { id: 'p_frame', type: 'INFORMATION_ONLY', prompt: '2. Frame the offer honestly: as-is, cash, chosen closing date, no commissions or repair asks. Never imply competing buyers, funding, or certainty that is not true.' },
      { id: 'p_number', type: 'CURRENCY', prompt: '3. Present the reviewed recommended number. Record what was presented:' },
      { id: 'p_reaction', type: 'LONG_TEXT', prompt: '4. Their reaction / counter:' },
      { id: 'p_next', type: 'LONG_TEXT', prompt: '5. Agreed next step:', required: true },
    ],
  },
];

/**
 * Landlord call — a rental listing, not a for-sale one (D-087).
 *
 * The person on this call has not decided to sell. They are trying to fill a vacancy, and
 * every day it sits empty costs them money — which is the only reason the call is worth
 * making. So the shape is different from the seller script: it does not assume a sale is on
 * the table, it establishes the cost of the vacancy first, and it asks the selling question
 * once, plainly, late, after there is a reason for them to entertain it.
 *
 * Wording is DRAFT pending owner and local professional review, like every other script here
 * (D-004). Nothing in it asserts a value, promises a price, or claims a timeline the workspace
 * cannot stand behind.
 */
export const LANDLORD_SCRIPT_SECTIONS: ScriptSection[] = [
  {
    id: 'll_permission', title: '1. Permission and identity',
    items: [
      { id: 'll_identity', type: 'INFORMATION_ONLY', prompt: 'Hi, this is {your name}. I saw your rental listing at {address} — I\'m not looking to rent it, I buy property in the area. Have you got two minutes?' },
      { id: 'll_ok_time', type: 'BOOLEAN', prompt: 'OK to talk now?' },
      { id: 'll_callback', type: 'DATETIME', prompt: 'If not — when is a better time?', showWhen: { field: 'll_ok_time', operator: 'EQUALS', value: 'false' } },
      { id: 'll_is_owner', type: 'SINGLE_SELECT', prompt: 'Are you the owner, or managing it for someone?', options: ['OWNER', 'PROPERTY_MANAGER', 'AGENT', 'UNKNOWN'], required: true },
      { id: 'll_owner_contact', type: 'LONG_TEXT', prompt: 'Who owns it, and what is the best way to reach them?', showWhen: { field: 'll_is_owner', operator: 'NOT_EQUALS', value: 'OWNER' } },
    ],
  },
  {
    id: 'll_vacancy', title: '2. The vacancy — what it is costing right now',
    items: [
      { id: 'll_confirm_addr', type: 'BOOLEAN', prompt: 'Confirm the address (read it back).', required: true },
      { id: 'll_asking_rent', type: 'CURRENCY', prompt: 'What are you asking a month?' },
      { id: 'll_days_vacant', type: 'NUMBER', prompt: 'How long has it been sitting empty?' },
      { id: 'll_showings', type: 'SINGLE_SELECT', prompt: 'How is the interest been — plenty of showings, or quiet?', options: ['STRONG', 'MIXED', 'QUIET', 'UNKNOWN'] },
      { id: 'll_dropped_rent', type: 'BOOLEAN', prompt: 'Have you had to come down on the rent yet?' },
    ],
  },
  {
    id: 'll_history', title: '3. How long they have held it, and how it has gone',
    items: [
      { id: 'll_years_held', type: 'NUMBER', prompt: 'How long have you owned it?' },
      { id: 'll_last_tenant', type: 'LONG_TEXT', prompt: 'What happened with the last tenant — did they move on, or was it a harder ending?' },
      { id: 'll_self_manage', type: 'SINGLE_SELECT', prompt: 'Do you manage it yourself, or is someone doing it for you?', options: ['SELF', 'MANAGER', 'MIXED', 'UNKNOWN'] },
      { id: 'll_other_units', type: 'NUMBER', prompt: 'Do you have other rentals, or is this the one?' },
    ],
  },
  {
    id: 'll_condition', title: '4. Condition — they know this one better than any seller',
    items: [
      { id: 'll_occupancy', type: 'SINGLE_SELECT', prompt: 'Is it empty right now, or is someone still in it?', options: ['VACANT', 'TENANT_OCCUPIED', 'OWNER_OCCUPIED', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
      { id: 'll_sqft', type: 'NUMBER', prompt: 'Roughly how many square feet?', fieldBinding: 'property.sqft' },
      { id: 'll_turn_work', type: 'LONG_TEXT', prompt: 'What did you have to put into it between tenants this time?' },
      { id: 'll_roof_age', type: 'LONG_TEXT', prompt: 'How old is the roof, and when was the AC last done?' },
      { id: 'll_known_issues', type: 'LONG_TEXT', prompt: 'Anything you already know needs doing that you have been putting off?' },
    ],
  },
  {
    id: 'll_the_question', title: '5. The question — asked once, plainly',
    items: [
      { id: 'll_would_sell', type: 'SINGLE_SELECT', prompt: 'If the number made sense and you did not have to fix anything or wait on a tenant — would you sell it instead of re-renting it?', options: ['YES', 'MAYBE', 'NO', 'UNKNOWN'], required: true },
      { id: 'll_why_not', type: 'LONG_TEXT', prompt: 'What would have to be true for that to be worth looking at?', showWhen: { field: 'll_would_sell', operator: 'NOT_EQUALS', value: 'YES' } },
      { id: 'll_price_thought', type: 'CURRENCY', prompt: 'Have you got a number in mind if you did sell?', showWhen: { field: 'll_would_sell', operator: 'NOT_EQUALS', value: 'NO' } },
      { id: 'll_timeframe', type: 'LONG_TEXT', prompt: 'And what sort of timeframe would suit you?', showWhen: { field: 'll_would_sell', operator: 'NOT_EQUALS', value: 'NO' } },
    ],
  },
  {
    id: 'll_close', title: '6. Next step, and permission to keep in touch',
    items: [
      { id: 'll_email', type: 'EMAIL', prompt: 'Best email to send something to?', fieldBinding: 'contact.email' },
      { id: 'll_phone', type: 'PHONE', prompt: 'And the best number for you?', fieldBinding: 'contact.phone' },
      { id: 'll_next_step', type: 'LONG_TEXT', prompt: 'What did you agree to do next, and by when?', required: true },
      // A no on selling today is not a no on the relationship, and the difference is worth
      // recording: a landlord who says "ask me again if it is still empty in a month" is a
      // scheduled follow-up, not a dead lead.
      { id: 'll_recontact', type: 'SINGLE_SELECT', prompt: 'Are they OK with a follow-up if it is still empty later?', options: ['YES', 'NO', 'UNKNOWN'] },
      { id: 'll_recontact_when', type: 'DATETIME', prompt: 'When should that be?', showWhen: { field: 'll_recontact', operator: 'EQUALS', value: 'YES' } },
    ],
  },
];
