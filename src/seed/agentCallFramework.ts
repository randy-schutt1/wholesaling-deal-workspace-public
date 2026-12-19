// Owner-supplied listing-agent call framework (2026-09-01).
//
// The spoken lines are the owner's own wording, kept verbatim as INFORMATION_ONLY items.
// Around them sit the capture controls used during the call: notes (LONG_TEXT), dropdowns
// (SINGLE_SELECT), and checkboxes (BOOLEAN / MULTI_SELECT), so answers land on the call
// session instead of on paper.
//
// Revised by the owner 2026-09-02: the agent-name confirmation moved up beside the line that
// asks for it, the opening-notes box was dropped, the two caution items were withdrawn, the
// closing reminder became the letter of intent, and the repeat-buyer ask was shortened.
// Wording remains DRAFT pending owner and local professional review (decision D-004).
//
// Published versions are append-only, so a change here does not edit anyone's script: it
// reaches existing installs as a NEW published version, recognised by the marker id in
// `services/scriptService.ensureOwnerFrameworksPublished`. Change an item's wording and you
// must move that marker, or the revision only ever reaches fresh installs.

import type { ScriptSection } from '../domain/types';
import { SYSTEM_CONDITION_OPTIONS } from '../domain/scriptConditions';

/**
 * Condition options reused for every building system asked about in section 2.
 *
 * Taken from `domain/scriptConditions` rather than written out here, because the same words
 * are matched on to drive the Upgrade Needs tick — two copies would eventually disagree, and
 * the failure would be silent: the dropdown would still work and the checkbox would just
 * stop following it.
 */
const SYSTEM_CONDITION = [...SYSTEM_CONDITION_OPTIONS];

export const AGENT_CALL_FRAMEWORK_SECTIONS: ScriptSection[] = [
  {
    id: 'f1_intro',
    title: '1. Intro',
    items: [
      // The opening line, then the two things it establishes — did you reach them, and who
      // are they — before the rest of the greeting. Both answers belong beside the question
      // that produces them rather than several lines further down.
      { id: 'f1_l1', type: 'INFORMATION_ONLY', prompt: 'Hi, is this {agent name}?' },
      { id: 'f1_reached', type: 'BOOLEAN', prompt: 'Reached the listing agent?', required: true },
      { id: 'f1_agent_name', type: 'TEXT', prompt: 'Agent name (as confirmed on the call)' },
      // Travels with `f1_reached`, which is the only thing that reveals it: separated from
      // its own trigger it appears out of nowhere, several questions below the "No".
      { id: 'f1_callback', type: 'DATETIME', prompt: 'Better time to call back', showWhen: { field: 'f1_reached', operator: 'EQUALS', value: 'false' } },
      { id: 'f1_l2', type: 'INFORMATION_ONLY', prompt: 'Hi {agent}. This is {your name}. How\'re you doing?' },
      { id: 'f1_l3', type: 'INFORMATION_ONLY', prompt: '(Let them respond.) {Agent name}, I\'m calling because I\'m interested in the property at {street name}.' },
      { id: 'f1_l4', type: 'INFORMATION_ONLY', prompt: 'I\'m an investor looking to make a cash offer. What can you tell me about the property? What\'s going on?' },
      // Captured against the linked agent's record the moment they are typed (owner,
      // 2026-09-06): a number or address given on the call is on the contact card before
      // the call ends, not after a confirmation step.
      { id: 'f1_agent_phone', type: 'PHONE', prompt: 'Agent direct phone (if different)', fieldBinding: 'contact.phone' },
      { id: 'f1_agent_email', type: 'EMAIL', prompt: 'Agent email', fieldBinding: 'contact.email' },
    ],
  },
  {
    id: 'f2_background',
    title: '2. House background',
    items: [
      { id: 'f2_open_notes', type: 'LONG_TEXT', prompt: 'What did they say about the property? (their words)' },

      { id: 'f2_l_condition', type: 'INFORMATION_ONLY', prompt: 'What kind of condition is it in… is it gonna need some work?' },
      { id: 'f2_condition', type: 'CONDITION_RATING', prompt: 'Overall condition (1 = full gut, 5 = move-in ready)', options: ['1', '2', '3', '4', '5'] },
      { id: 'f2_condition_notes', type: 'LONG_TEXT', prompt: 'Condition notes in their words' },

      { id: 'f2_l_systems', type: 'INFORMATION_ONLY', prompt: 'Tell me about the roof, plumbing, HVAC, electrical, flooring and foundation, impact windows, and whether there\'s cast iron plumbing.' },
      { id: 'f2_roof', type: 'SINGLE_SELECT', prompt: 'Roof', options: SYSTEM_CONDITION },
      { id: 'f2_roof_age', type: 'TEXT', prompt: 'Roof age / last replaced (if given)' },
      { id: 'f2_plumbing', type: 'SINGLE_SELECT', prompt: 'Plumbing', options: SYSTEM_CONDITION },
      { id: 'f2_hvac', type: 'SINGLE_SELECT', prompt: 'HVAC', options: SYSTEM_CONDITION },
      { id: 'f2_electrical', type: 'SINGLE_SELECT', prompt: 'Electrical', options: SYSTEM_CONDITION },
      { id: 'f2_flooring', type: 'SINGLE_SELECT', prompt: 'Flooring', options: SYSTEM_CONDITION },
      { id: 'f2_foundation', type: 'SINGLE_SELECT', prompt: 'Foundation', options: SYSTEM_CONDITION },
      { id: 'f2_impact_windows', type: 'SINGLE_SELECT', prompt: 'Impact windows?', options: ['YES — full impact', 'PARTIAL', 'NO', 'UNKNOWN'] },
      { id: 'f2_cast_iron', type: 'SINGLE_SELECT', prompt: 'Cast iron plumbing?', options: ['YES — still cast iron', 'NO — replaced / PVC', 'PARTIALLY REPLACED', 'UNKNOWN'] },

      // Moved below the systems questions (owner, 2026-09-02). The factual walk-through of
      // the house comes first; the commercial questions — who else is bidding, why they are
      // selling, how badly — come once the agent is already talking.
      { id: 'f2_l_offers', type: 'INFORMATION_ONLY', prompt: 'Have you gotten any other offers?' },
      { id: 'f2_other_offers', type: 'SINGLE_SELECT', prompt: 'Other offers received?', options: ['YES', 'NO', 'WOULD NOT SAY', 'UNKNOWN'], fieldBinding: 'conversation.hasOtherOffers' },
      { id: 'f2_offer_detail', type: 'LONG_TEXT', prompt: 'What did they share about those offers — price, terms, timing?', showWhen: { field: 'f2_other_offers', operator: 'EQUALS', value: 'YES' } },

      { id: 'f2_l_why', type: 'INFORMATION_ONLY', prompt: 'Why do they want to sell?' },
      { id: 'f2_motivation', type: 'LONG_TEXT', prompt: 'Seller motivation, as reported by the agent' },
      { id: 'f2_urgency', type: 'SINGLE_SELECT', prompt: 'How motivated do they sound?', options: ['VERY — needs out fast', 'SOMEWHAT', 'NOT PARTICULARLY', 'UNKNOWN'] },

      { id: 'f2_l_tenant', type: 'INFORMATION_ONLY', prompt: 'What\'s the tenant situation? Anyone living there?' },
      { id: 'f2_occupancy', type: 'SINGLE_SELECT', prompt: 'Occupancy', options: ['VACANT', 'OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'UNKNOWN'], fieldBinding: 'property.occupancyStatus' },
      { id: 'f2_tenant_notes', type: 'LONG_TEXT', prompt: 'Lease terms, rent, move-out expectations', showWhen: { field: 'f2_occupancy', operator: 'EQUALS', value: 'TENANT_OCCUPIED' } },
    ],
  },
  {
    id: 'f3_transition',
    title: '3. Transition to the offer',
    items: [
      { id: 'f3_l_rep', type: 'INFORMATION_ONLY', prompt: 'So you know, we\'re unrepresented. If they went with our offer, would you be able to represent us? Could you do that so you get the commission for it?' },
      { id: 'f3_representation', type: 'SINGLE_SELECT', prompt: 'Can the agent act for us?', options: ['YES — will represent us', 'TRANSACTION BROKER / NEUTRAL', 'NO — seller side only', 'NEEDS BROKER APPROVAL', 'UNKNOWN'] },
      { id: 'f3_rep_notes', type: 'LONG_TEXT', prompt: 'Representation notes — exactly what they said (record only; do not propose terms)' },

      { id: 'f3_l_arv', type: 'INFORMATION_ONLY', prompt: 'What do you think we could get after repairs?' },
      { id: 'f3_agent_arv', type: 'CURRENCY', prompt: 'Agent\'s after-repair number' },
      { id: 'f3_l_arv_basis', type: 'INFORMATION_ONLY', prompt: 'How\'d you get that number?' },
      { id: 'f3_arv_basis', type: 'LONG_TEXT', prompt: 'How they arrived at it (comps? gut feel? recent sale?) — this is REPORTED, not verified' },

      { id: 'f3_l_firm', type: 'INFORMATION_ONLY', prompt: 'Are they firm on their number?' },
      { id: 'f3_firmness', type: 'SINGLE_SELECT', prompt: 'How firm is the seller?', options: ['FIRM', 'SOME FLEXIBILITY', 'VERY FLEXIBLE', 'UNKNOWN'] },

      { id: 'f3_l_where', type: 'INFORMATION_ONLY', prompt: 'Where do you think we\'d need to be at?' },
      { id: 'f3_agent_number', type: 'CURRENCY', prompt: 'Number the agent says would work' },

      { id: 'f3_l_broom', type: 'INFORMATION_ONLY', prompt: 'Would it be broom swept — empty — when we get it?' },
      { id: 'f3_broom_swept', type: 'SINGLE_SELECT', prompt: 'Delivered broom swept / empty?', options: ['YES', 'NO — contents remain', 'UNKNOWN'] },
      { id: 'f3_notes', type: 'LONG_TEXT', prompt: 'Anything else from this part of the call' },
    ],
  },
  {
    id: 'f4_offer',
    title: '4. Making the offer',
    items: [
      { id: 'f4_l_needs', type: 'INFORMATION_ONLY', prompt: 'Ultimately, it needs… (walk through the items you\'re pricing in)' },
      {
        id: 'f4_scope', type: 'MULTI_SELECT', prompt: 'Items to cite when justifying the number',
        options: ['Roof', 'HVAC', 'Plumbing', 'Floor', 'Foundation', 'Electrical', 'Bathroom', 'Kitchen', 'Garage', 'Driveway', 'Gate', 'Paint', 'Impact windows', 'Cast iron replacement'],
      },
      { id: 'f4_l_number', type: 'INFORMATION_ONLY', prompt: 'If we factor in rehab and profit and closing and carrying, all of that — I need to be down in the {offer price}s… so I know it\'s quite a bit lower.' },
      { id: 'f4_verbal_amount', type: 'CURRENCY', prompt: 'Verbal number you stated on this call' },

      { id: 'f4_l_float', type: 'INFORMATION_ONLY', prompt: 'Before we spend time on paperwork, would you be open to just floating that number verbally to see how they react?' },
      { id: 'f4_will_float', type: 'BOOLEAN', prompt: 'Agent agreed to float the number to the seller?' },
      {
        id: 'f4_l_objection', type: 'INFORMATION_ONLY',
        prompt: 'I know they might say no, but bringing them a low cash offer helps you condition the seller to market reality and sets you up for a price reduction later. Can you at least pitch it to them?',
        showWhen: { field: 'f4_will_float', operator: 'EQUALS', value: 'false' },
      },
      { id: 'f4_reaction', type: 'SINGLE_SELECT', prompt: 'Where it landed', options: ['WILL PRESENT IT', 'PUSHED BACK — still presenting', 'WANTS IT IN WRITING FIRST', 'REFUSED TO PRESENT', 'UNKNOWN'] },
      { id: 'f4_reaction_notes', type: 'LONG_TEXT', prompt: 'Their exact words' },
      {
        id: 'f4_loi', type: 'INFORMATION_ONLY',
        prompt: 'I\'ll send over a letter of intent with my offer so you have it in writing.',
      },
    ],
  },
  {
    id: 'f5_process',
    title: '5. Process & logistics',
    items: [
      { id: 'f5_l_walkthrough', type: 'INFORMATION_ONLY', prompt: 'If we had an accepted price and you wrote up an offer, I\'d just need a couple of days to send someone to do a walkthrough — get me full pictures, make sure nothing weird is going on like foundation, unlevel floors, that kind of thing.' },
      { id: 'f5_l_earnest', type: 'INFORMATION_ONLY', prompt: 'Then we\'d send the earnest money to the title company.' },
      { id: 'f5_l_cash', type: 'INFORMATION_ONLY', prompt: 'We are cash. We can give you a proof of funds and all that. We close within 30 days.' },
      { id: 'f5_walkthrough_days', type: 'NUMBER', prompt: 'Days you asked for to complete the walkthrough' },
      { id: 'f5_access_agreed', type: 'BOOLEAN', prompt: 'Agent agreed to the walkthrough window?' },
      { id: 'f5_pof_requested', type: 'BOOLEAN', prompt: 'Agent asked for proof of funds?' },
      { id: 'f5_title_company', type: 'TEXT', prompt: 'Title company named (if any)' },
      { id: 'f5_close_days', type: 'NUMBER', prompt: 'Close timeline discussed (days)' },
      { id: 'f5_logistics_notes', type: 'LONG_TEXT', prompt: 'Logistics notes — access, lockbox, contract preferences' },
      { id: 'f5_next_step', type: 'SINGLE_SELECT', prompt: 'Agreed next step', options: ['SEND PROOF OF FUNDS', 'AGENT PRESENTING THE NUMBER', 'WRITE UP THE OFFER', 'WAIT FOR SELLER', 'FOLLOW UP LATER', 'NO — DEAD'], required: true },
    ],
  },
  {
    id: 'f6_relationship',
    title: '6. Relationship building',
    items: [
      { id: 'f6_l_repeat', type: 'INFORMATION_ONLY', prompt: 'I understand this one might not work out for my numbers. But I buy consistently. Do you have anything else in the inventory for me to check out?' },
      { id: 'f6_asked', type: 'BOOLEAN', prompt: 'Asked for first look on future listings?' },
      { id: 'f6_receptive', type: 'SINGLE_SELECT', prompt: 'How receptive were they?', options: ['YES — will call me first', 'MAYBE', 'NO', 'UNKNOWN'] },
      { id: 'f6_other_inventory', type: 'LONG_TEXT', prompt: 'Other inventory or pocket listings they mentioned' },
      { id: 'f6_add_followup', type: 'BOOLEAN', prompt: 'Add this agent to the repeat-buyer follow-up list?' },
      { id: 'f6_notes', type: 'LONG_TEXT', prompt: 'Relationship notes' },
    ],
  },
];

export const AGENT_FRAMEWORK_DRAFT_NOTE =
  'Owner-supplied call framework, revised 2026-09-02. Two lines still assert facts this '
  + 'workspace cannot verify and that the agent may pass to the seller: the '
  + 'representation/commission ask in section 3 (dual agency and transaction brokerage are '
  + 'regulated and vary by state) and the proof-of-funds / 30-day close claim in section 5. '
  + 'The cautions that sat beside them were withdrawn at the owner\'s request; say both only '
  + 'when they are true. Wording otherwise as supplied by the owner.';

/**
 * Objection responses (owner-supplied, 2026-09-01). Three objections, each with the line to
 * say and a place to record what actually came back — the response library is only useful if
 * you can see later which rebuttals moved a seller and which did not.
 */
export const OBJECTION_FRAMEWORK_SECTIONS: ScriptSection[] = [
  {
    id: 'o1_too_low',
    title: 'Objection 1 — "Your offer is too low"',
    items: [
      { id: 'o1_say', type: 'INFORMATION_ONLY', prompt: 'I hear you, and you\'re right that it\'s below list. That number is what\'s left after rehab, holding, closing, and a margin — I\'m buying cash and as-is, so the condition comes out of my side, not theirs.' },
      { id: 'o1_say2', type: 'INFORMATION_ONLY', prompt: 'I know they might say no. Bringing them a cash offer still helps you condition the seller to market reality and sets you up for a price reduction later. Can you at least put it in front of them?' },
      { id: 'o1_used', type: 'BOOLEAN', prompt: 'Used this objection?' },
      { id: 'o1_result', type: 'SINGLE_SELECT', prompt: 'How did it land?', options: ['AGREED TO PRESENT IT', 'COUNTERED', 'STILL REFUSED', 'ENDED THE CALL', 'UNKNOWN'] },
      { id: 'o1_counter', type: 'CURRENCY', prompt: 'Counter number, if one came back', showWhen: { field: 'o1_result', operator: 'EQUALS', value: 'COUNTERED' } },
      { id: 'o1_notes', type: 'LONG_TEXT', prompt: 'What they actually said' },
    ],
  },
  {
    id: 'o2_think',
    title: 'Objection 2 — "I need to think about it"',
    items: [
      { id: 'o2_say', type: 'INFORMATION_ONLY', prompt: 'That\'s fair — it\'s a real decision. So I know what to leave you with: is it the number itself, the timing, or something about how the sale would work?' },
      { id: 'o2_say2', type: 'INFORMATION_ONLY', prompt: 'Nothing is binding at this stage. If it helps, I can put the number in writing so they\'re looking at something concrete rather than a conversation. When should I check back?' },
      { id: 'o2_used', type: 'BOOLEAN', prompt: 'Used this objection?' },
      { id: 'o2_real_reason', type: 'SINGLE_SELECT', prompt: 'What is actually holding it up?', options: ['PRICE', 'TIMING', 'PROCESS / HOW IT WORKS', 'ANOTHER DECISION MAKER', 'NOT MOTIVATED', 'WOULD NOT SAY'] },
      { id: 'o2_callback', type: 'DATE', prompt: 'Agreed date to check back' },
      { id: 'o2_notes', type: 'LONG_TEXT', prompt: 'What they actually said' },
    ],
  },
  {
    id: 'o3_agent',
    title: 'Objection 3 — "I want to talk to an agent"',
    items: [
      { id: 'o3_say', type: 'INFORMATION_ONLY', prompt: 'Absolutely — you should. An agent will give you a listed price, and that\'s a different product than what I\'m offering: mine is cash, as-is, no repairs, no showings, and a short close.' },
      { id: 'o3_say2', type: 'INFORMATION_ONLY', prompt: 'Talk to them, get their number, and keep mine as the certainty option. If the listed route stalls or the repairs come back heavy, call me and it\'s still here.' },
      {
        id: 'o3_caution', type: 'INFORMATION_ONLY',
        prompt: '⚠ Do not discourage anyone from seeking professional representation, and do not compare your offer to a listed price as though they were the same thing. Say what your offer is; let them weigh it.',
      },
      { id: 'o3_used', type: 'BOOLEAN', prompt: 'Used this objection?' },
      { id: 'o3_result', type: 'SINGLE_SELECT', prompt: 'Where did it land?', options: ['KEEPING ME AS A BACKUP', 'LISTING WITH AN AGENT', 'STILL DECIDING', 'UNKNOWN'] },
      { id: 'o3_followup', type: 'DATE', prompt: 'When to follow up' },
      { id: 'o3_notes', type: 'LONG_TEXT', prompt: 'What they actually said' },
    ],
  },
];

/**
 * Script lines withdrawn from the framework after publication.
 *
 * Published script versions are append-only — the history of what was said, and from which
 * wording, is exactly what a call record is evidence of — so a retired line cannot be edited
 * out of versions that already exist. It is suppressed at render instead, by id. Removing it
 * from the sections above stops it reaching new installs; this set stops it reaching
 * operators who already have it.
 *
 * Ids only, never prompt text: a match on wording would silently start hiding a different
 * question the day someone rephrases one.
 */
export const RETIRED_SCRIPT_ITEM_IDS: ReadonlySet<string> = new Set([
  // Dual-agency / representation caution. Withdrawn at the owner's request 2026-09-02.
  'f3_caution_rep',
  // Withdrawn 2026-09-02. All three are absent from the current framework, so this set only
  // matters for a call resumed against a version that still carries them.
  'f1_notes',           // "Opening notes — how they responded, tone, anything volunteered"
  'f4_reminder',        // verbal-offer / Offers-tab reminder, replaced by `f4_loi`
  'f5_caution_cash',    // proof-of-funds and 30-day-close caution
  'f2_systems_notes',   // "Systems notes — anything specific they mentioned"
  // Seller script, replaced by the owner's own opening 2026-09-19 (introduction, confirm
  // sell, confirm price). Ids from other audiences live in the same set because the drawer
  // filters every script through it.
  's_identity',         // "Hi, this is {your name}. I'm a local investor…"
  's_confirm',          // "Confirmed speaking with an owner/decision maker…"
]);

/**
 * The one script answer that is also a record elsewhere.
 *
 * "Agent name" and the LISTING_AGENT contact on the property are the same fact, and typing
 * it twice is how the two drift apart. The drawer renders this item against the linked
 * contact instead of as a bare text box: the contact's name is shown for confirmation, and
 * a correction typed here is written back to the contact.
 *
 * Matched by id, like `RETIRED_SCRIPT_ITEM_IDS`, so it keeps working on script versions
 * already published — those are append-only and cannot gain a new field.
 */
export const AGENT_NAME_ITEM_ID = 'f1_agent_name';
