/**
 * The popup: read the page, show what was read, send it on one click.
 *
 * Everything it renders goes in as text, never as markup — the values come off a web page, and
 * a popup that interpolated them into HTML would be handing that page a script tag.
 */

import {
  STALE_WORKER, getSettings, isZillowPropertyUrl, isZillowResultsUrl,
} from './lib/settings.js';
import { renderCompsView } from './comps.js';

const body = document.getElementById('body');
const target = document.getElementById('target');

document.getElementById('settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

/** Build an element without ever parsing a string as HTML. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function render(...nodes) {
  body.replaceChildren(...nodes);
}

/** Dollars, because the capture reports the page's own figures before WDW normalizes them. */
function dollars(value) {
  if (typeof value !== 'number' || !isFinite(value)) return '';
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function statusLabel(raw) {
  const v = String(raw ?? '').replace(/_/g, ' ').toLowerCase().trim();
  if (!v) return '';
  return v.charAt(0).toUpperCase() + v.slice(1);
}

function showError(message, onRetry) {
  if (STALE_WORKER.test(String(message ?? ''))) {
    const nodes = [
      el('div', 'banner warn', 'The extension needs restarting'),
      el('p', 'detail',
        'Its background worker is running an older version of itself, so it did not understand '
        + 'what the popup asked for. Chrome keeps that worker alive when an unpacked extension '
        + 'is reloaded, which is why the reload arrow does not always clear it.'),
      el('p', 'detail',
        'Open chrome://extensions, switch "Add to WDW" OFF and then ON, and try again.'),
    ];
    if (onRetry) {
      const retry = el('button', 'btn secondary', 'Try again');
      retry.addEventListener('click', onRetry);
      nodes.push(retry);
    }
    render(...nodes);
    return;
  }
  const nodes = [el('div', 'banner bad', message)];
  if (onRetry) {
    const retry = el('button', 'btn secondary', 'Try again');
    retry.addEventListener('click', onRetry);
    nodes.push(retry);
  }
  render(...nodes);
}

function send(message) {
  return chrome.runtime.sendMessage(message);
}

/** The preview card, and the button that commits it. */
function showPreview(capture) {
  const address = capture.address ?? {};
  const listing = capture.listing ?? {};
  const facts = capture.facts ?? {};

  const locality = [address.city, [address.state, address.zip].filter(Boolean).join(' ')]
    .filter((s) => s && String(s).trim()).join(', ');

  const nodes = [
    el('h1', null, [address.street, address.unit ? `Unit ${address.unit}` : ''].filter(Boolean).join(', ')),
  ];
  if (locality) nodes.push(el('p', 'locality', locality));

  const price = el('p', 'price');
  if (listing.price) price.textContent = dollars(listing.price);
  else price.appendChild(el('span', 'none', 'No price on the page'));
  nodes.push(price);

  const facts2 = el('div', 'facts');
  const chip = (text, cls) => { if (text) facts2.appendChild(el('span', cls ? `chip ${cls}` : 'chip', text)); };
  chip(facts.beds ? `${facts.beds} bd` : '');
  chip(facts.baths ? `${facts.baths} ba` : '');
  chip(facts.sqft ? `${Number(facts.sqft).toLocaleString('en-US')} sqft` : '');
  chip(facts.yearBuilt ? `Built ${facts.yearBuilt}` : '');
  chip(statusLabel(listing.status));
  chip(typeof listing.daysOnMarket === 'number' ? `${listing.daysOnMarket} days on market` : '');
  if (listing.forSaleByOwner === true) chip('For sale by owner', 'fsbo');
  else if (capture.agent && (capture.agent.name || capture.agent.brokerage)) {
    chip(`Agent: ${capture.agent.name || capture.agent.brokerage}`, 'agent');
  }
  if (facts2.childElementCount > 0) nodes.push(facts2);

  // County-record facts (D-156), when the page stated them.
  const pr = capture.publicRecord ?? {};
  const records = el('div', 'facts');
  const rchip = (text) => { if (text) records.appendChild(el('span', 'chip record', text)); };
  if (pr.lastSoldPrice || pr.lastSoldDate) {
    rchip(`Last sold ${[dollars(pr.lastSoldPrice), pr.lastSoldDate ? pr.lastSoldDate.slice(0, 4) : ''].filter(Boolean).join(' · ')}`);
  }
  if (pr.annualTax) rchip(`Tax ${dollars(pr.annualTax)}/yr${pr.annualTaxYear ? ` (${pr.annualTaxYear})` : ''}`);
  if (pr.taxAssessedValue) rchip(`Assessed ${dollars(pr.taxAssessedValue)}`);
  if (typeof facts.hoaMonthly === 'number' && facts.hoaMonthly > 0) rchip(`HOA ${dollars(facts.hoaMonthly)}/mo`);
  else if (facts.hasHoa === false) rchip('No HOA');
  if (records.childElementCount > 0) nodes.push(records);

  // Is this house already in WDW? (D-156) Asked before anything is saved, so a lead imported
  // from LeadZolo gets this Zillow link instead of a second record being made beside it.
  const match = createMatchPanel(capture);
  nodes.push(match.node);

  // Who the page's contact is (D-150). Only sent when the operator chooses: WDW weighs the page's
  // own evidence otherwise, and an FSBO page alone never makes a phone the owner's.
  const contact = capture.agent && (capture.agent.name || capture.agent.phone || capture.agent.brokerage)
    ? capture.agent : null;
  let contactRole = '';
  if (contact) {
    const box = el('fieldset', 'choice');
    box.appendChild(el('legend', null, `Who is ${contact.name || contact.brokerage || formatPhone(contact.phone)}?`));
    const suggested = suggestRole(listing.forSaleByOwner, contact);
    for (const [value, label] of [['SELLER', 'Owner'], ['LISTING_AGENT', 'Listing agent'], ['UNKNOWN', 'Not sure']]) {
      const lab = el('label', 'radio');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'contact-role';
      input.value = value;
      input.checked = value === suggested;
      input.addEventListener('change', () => { contactRole = value; });
      lab.append(input, document.createTextNode(` ${label}`));
      box.appendChild(lab);
    }
    box.appendChild(el('p', 'detail', suggested === 'UNKNOWN'
      ? 'The page does not say whose number this is. "Not sure" keeps it out of Calls until you confirm.'
      : 'Suggested from the page. Change it if you know better.'));
    nodes.push(box);
  }

  // "From a PPL provider" (D-150, provider buttons and seller D-151). Off every time the popup
  // opens — a remembered tick would quietly label every later Zillow capture as bought. The
  // seller's name and number are what the provider shows, typed here so the WDW lead can be
  // matched back to the provider's own record.
  const ppl = el('fieldset', 'choice ppl');
  const pplToggle = document.createElement('input');
  pplToggle.type = 'checkbox';
  pplToggle.id = 'also-ppl';
  const pplLabel = el('label', 'check');
  pplLabel.htmlFor = 'also-ppl';
  pplLabel.append(pplToggle, document.createTextNode(' From a PPL provider'));
  ppl.appendChild(pplLabel);
  const pplFields = el('div', 'ppl-fields');
  pplFields.hidden = true;

  const providers = el('div', 'provider-row');
  providers.setAttribute('role', 'radiogroup');
  providers.setAttribute('aria-label', 'PPL provider');
  let providerValue = PPL_PROVIDERS[0].value;
  for (const p of PPL_PROVIDERS) {
    const lab = el('label', 'provider-pill');
    lab.title = p.title;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'ppl-provider';
    input.value = p.value;
    input.checked = p.value === providerValue;
    input.addEventListener('change', () => {
      providerValue = p.value;
      otherProvider.hidden = providerValue !== '__other';
      if (!otherProvider.hidden) otherProvider.focus();
    });
    lab.append(input, el('span', null, p.short));
    providers.appendChild(lab);
  }
  const otherProvider = textInput('Vendor name', 'Other PPL vendor');
  otherProvider.hidden = true;
  const sellerName = textInput('Seller name', 'Seller name');
  const sellerPhone = textInput('Seller phone', 'Seller phone');
  sellerPhone.type = 'tel';
  sellerPhone.inputMode = 'tel';
  const phoneError = el('p', 'detail warn-text', '');
  phoneError.hidden = true;
  sellerPhone.addEventListener('input', () => { phoneError.hidden = true; });
  const ref = textInput('Their lead ID or link (optional)', 'PPL lead ID or link');
  const received = document.createElement('input');
  received.type = 'date';
  received.setAttribute('aria-label', 'Date received');
  const receivedLabel = el('label', 'small', 'Received ');
  receivedLabel.appendChild(received);
  pplFields.append(providers, otherProvider, sellerName, sellerPhone, phoneError, ref, receivedLabel,
    el('p', 'detail', 'Name and number as the provider shows them — that is how you match this lead back. Leave the date blank if you do not know it; WDW never guesses one.'));
  ppl.appendChild(pplFields);
  pplToggle.addEventListener('change', () => {
    pplFields.hidden = !pplToggle.checked;
    if (pplToggle.checked) sellerName.focus();
  });
  nodes.push(ppl);

  const add = el('button', 'btn', 'Add to WDW');
  nodes.push(add);
  match.onChange((state) => {
    add.disabled = !state.ready;
    add.textContent = state.buttonLabel;
  });

  // The page state still described a different property even after a reload. Say so rather
  // than presenting whatever the URL and the visible text could salvage as if it were whole.
  if (capture.readFrom && capture.readFrom.staleState) {
    nodes.push(el('p', 'detail',
      'Zillow is still serving this page the data of a different listing. The address above '
      + 'comes from the link, so it is right — but check the numbers before you rely on them.'));
  }

  // Say plainly when the page gave us almost nothing, rather than looking confident about it.
  const thin = !listing.price && !facts.beds && !facts.sqft;
  if (thin) {
    nodes.push(el('p', 'detail',
      'Only the address and the link were readable on this page. WDW will try its own parser on the page text as well.'));
  }

  add.addEventListener('click', async () => {
    let pplChoice = null;
    if (pplToggle.checked) {
      const name = providerValue === '__other' ? otherProvider.value.trim() : providerValue;
      if (providerValue === '__other' && !name) {
        otherProvider.focus();
        return;
      }
      const phoneDigits = tenDigits(sellerPhone.value);
      if (sellerPhone.value.trim() && !phoneDigits) {
        phoneError.textContent = 'That phone number is not 10 digits — fix it or clear it.';
        phoneError.hidden = false;
        sellerPhone.focus();
        return;
      }
      pplChoice = {
        isPpl: true, provider: name, providerRef: ref.value.trim(), receivedAt: received.value,
        sellerName: sellerName.value.trim().replace(/\s+/g, ' '), sellerPhone: phoneDigits,
      };
    }
    add.disabled = true;
    add.textContent = 'Adding…';
    const target = match.target();
    const payload = {
      ...capture,
      ...(pplChoice ? { ppl: pplChoice } : {}),
      ...(contactRole ? { contactRole } : {}),
      ...(target.attachTo ? { attachTo: target.attachTo } : {}),
      ...(target.replaceListingUrl ? { replaceListingUrl: true } : {}),
    };
    const response = await send({ type: 'INGEST', payload });
    if (!response || !response.ok) {
      showError((response && response.message) || 'WDW did not answer.', () => showPreview(capture));
      return;
    }
    showResult(response.result, response.wdwTabId, pplChoice);
  });

  render(...nodes);
}

/**
 * The "already in WDW?" panel (D-156).
 *
 * Three answers, from WDW's own lookup:
 *   - EXACT: the same listing, link or address is already a record. Saving attaches to it.
 *   - POSSIBLE: same house number and street, written differently (no ZIP, "Northwest" vs "NW").
 *     The operator must choose — attach to one of them, or create a new record. Nothing is
 *     preselected, because a wrong guess puts this Zillow link on somebody else's house.
 *   - NONE: a new property.
 * A search box lets the operator pick any record themselves when the match missed.
 *
 * An older WDW (no lookup) or an unreachable one leaves the plain save enabled, exactly as before.
 */
function createMatchPanel(capture) {
  const node = el('section', 'match');
  let listeners = [];
  let choice = { mode: 'checking', attachTo: '', candidate: null };
  let replaceLink = false;

  const emit = () => {
    const state = buttonState();
    for (const fn of listeners) fn(state);
  };

  function buttonState() {
    if (choice.mode === 'checking') return { ready: false, buttonLabel: 'Checking WDW…' };
    if (choice.mode === 'choose') return { ready: false, buttonLabel: 'Choose a record above' };
    if (choice.mode === 'attach' || choice.mode === 'exact') {
      return { ready: true, buttonLabel: 'Attach Zillow to this record' };
    }
    return { ready: true, buttonLabel: choice.mode === 'new' && choice.fromPossible ? 'Create a new record' : 'Add to WDW' };
  }

  function candidateCard(c, { selectable, selected, onSelect }) {
    const card = el(selectable ? 'label' : 'div', selected ? 'cand selected' : 'cand');
    if (selectable) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'match-choice';
      input.checked = !!selected;
      input.addEventListener('change', onSelect);
      card.appendChild(input);
    }
    const text = el('div', 'cand-text');
    text.appendChild(el('strong', null, c.address));
    const meta = [c.source, c.sellerName ? `seller ${c.sellerName}` : '', c.stage].filter(Boolean).join(' · ');
    if (meta) text.appendChild(el('span', 'cand-meta', meta));
    if (c.archived) text.appendChild(el('span', 'cand-meta warn-text', 'Archived in WDW'));
    if (c.differences && c.differences.length) {
      text.appendChild(el('span', 'cand-meta', `Differs: ${c.differences.join('; ')}`));
    }
    card.appendChild(text);
    return card;
  }

  /** The "it already has a different link" warning, with the one way to override it. */
  function linkConflictNodes(c) {
    if (!c || !c.linkConflict) return [];
    const box = el('div', 'conflict');
    box.appendChild(el('p', 'detail warn-text', 'This record already has a different listing link:'));
    const link = el('p', 'detail url', c.listingUrl);
    box.appendChild(link);
    const lab = el('label', 'check');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = replaceLink;
    input.addEventListener('change', () => { replaceLink = input.checked; });
    lab.append(input, document.createTextNode(' Use this Zillow link instead'));
    box.appendChild(lab);
    box.appendChild(el('p', 'detail', 'Left unticked, the old link stays and this listing is still saved on the record.'));
    return [box];
  }

  function searchNodes() {
    const wrap = el('div', 'search');
    const toggle = el('button', 'link', 'Wrong record? Search WDW');
    toggle.type = 'button';
    const box = el('div', 'search-box');
    box.hidden = true;
    const input = textInput('Street, city or ZIP', 'Search WDW records');
    const results = el('div', 'search-results');
    box.append(input, results);
    toggle.addEventListener('click', () => {
      box.hidden = !box.hidden;
      if (!box.hidden) input.focus();
    });
    let timer = null;
    let seq = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value.trim();
        const mine = ++seq;
        if (q.replace(/\s/g, '').length < 2) { results.replaceChildren(); return; }
        results.replaceChildren(el('p', 'status', 'Searching…'));
        const response = await send({ type: 'SEARCH', payload: { query: q, url: capture.url } });
        if (mine !== seq) return; // a newer search is on its way
        if (!response || !response.ok) {
          results.replaceChildren(el('p', 'detail warn-text', (response && response.message) || 'WDW did not answer.'));
          return;
        }
        if (!response.candidates.length) {
          results.replaceChildren(el('p', 'detail', 'No WDW record matches that.'));
          return;
        }
        results.replaceChildren(...response.candidates.map((c) => {
          const card = candidateCard(c, { selectable: false });
          const pick = el('button', 'btn secondary small', 'Attach to this');
          pick.type = 'button';
          pick.addEventListener('click', () => {
            choice = { mode: 'attach', attachTo: c.propertyId, candidate: c, picked: true };
            replaceLink = false;
            box.hidden = true;
            input.value = '';
            results.replaceChildren();
            draw(null);
          });
          card.appendChild(pick);
          return card;
        }));
      }, 250);
    });
    wrap.append(toggle, box);
    return wrap;
  }

  let lookup = null;
  const search = searchNodes();

  function draw(error) {
    const parts = [];
    if (error) {
      parts.push(el('p', 'detail warn-text', `Could not check WDW for this house first: ${error} Saving still matches on the listing and the address.`));
    } else if (choice.mode === 'checking') {
      parts.push(el('p', 'status', 'Checking WDW for this house…'));
    } else if (choice.picked) {
      parts.push(el('div', 'banner warn', 'Attaching to the record you picked'));
      parts.push(candidateCard(choice.candidate, { selectable: false }));
      parts.push(...linkConflictNodes(choice.candidate));
      const undo = el('button', 'link', 'Undo — let WDW match it');
      undo.type = 'button';
      undo.addEventListener('click', () => { applyLookup(lookup); });
      parts.push(undo);
    } else if (lookup.match === 'EXACT') {
      const c = lookup.candidates[0];
      parts.push(el('div', 'banner warn', 'Already in WDW'));
      parts.push(candidateCard(c, { selectable: false }));
      parts.push(...linkConflictNodes(c));
    } else if (lookup.match === 'POSSIBLE') {
      parts.push(el('div', 'banner warn', lookup.candidates.length === 1 ? 'Possible match in WDW' : 'Possible matches in WDW'));
      parts.push(el('p', 'detail', 'Same house number and street, written differently. Is it the same house?'));
      for (const c of lookup.candidates) {
        parts.push(candidateCard(c, {
          selectable: true,
          selected: choice.mode === 'attach' && choice.attachTo === c.propertyId,
          onSelect: () => {
            choice = { mode: 'attach', attachTo: c.propertyId, candidate: c };
            replaceLink = false;
            draw(null);
          },
        }));
        if (choice.mode === 'attach' && choice.attachTo === c.propertyId) parts.push(...linkConflictNodes(c));
      }
      parts.push(candidateCard({ address: 'None of these — create a new record' }, {
        selectable: true,
        selected: choice.mode === 'new',
        onSelect: () => { choice = { mode: 'new', attachTo: '', candidate: null, fromPossible: true }; draw(null); },
      }));
    } else {
      parts.push(el('p', 'detail ok-text', 'Not in WDW yet — this will be a new property.'));
    }
    if (!error && choice.mode !== 'checking') parts.push(search);
    node.replaceChildren(...parts);
    emit();
  }

  function applyLookup(result) {
    lookup = result;
    replaceLink = false;
    if (result.match === 'EXACT') choice = { mode: 'exact', attachTo: '', candidate: result.candidates[0] };
    else if (result.match === 'POSSIBLE') choice = { mode: 'choose', attachTo: '', candidate: null };
    else choice = { mode: 'new', attachTo: '', candidate: null };
    draw(null);
  }

  draw(null);
  send({ type: 'LOOKUP', payload: capture }).then((response) => {
    if (response && response.ok) applyLookup(response.result);
    else {
      choice = { mode: 'unchecked', attachTo: '', candidate: null };
      draw((response && response.message) || 'WDW did not answer.');
    }
  }, (e) => {
    choice = { mode: 'unchecked', attachTo: '', candidate: null };
    draw(String(e && e.message ? e.message : e));
  });

  return {
    node,
    onChange(fn) { listeners.push(fn); fn(buttonState()); },
    target() {
      const c = choice.candidate;
      return {
        attachTo: choice.mode === 'attach' ? choice.attachTo : '',
        replaceListingUrl: !!(c && c.linkConflict && replaceLink),
      };
    },
  };
}

/** Field names WDW reports in `filled`, in the operator's words. */
const FILLED_LABELS = {
  listingUrl: 'Zillow link', 'listingUrl (replaced)': 'Zillow link (replaced)', askingPrice: 'asking price',
  yearBuilt: 'year built', lotSize: 'lot size', propertyType: 'property type', apn: 'parcel number',
  coordinates: 'map position', sqft: 'square footage',
};

/**
 * The providers the owner buys from (D-151), by the shorthand on the buttons. `value` is the
 * name WDW records — it must match `PPL_PROVIDERS` in WDW's `domain/leadIdentity.ts`.
 */
const PPL_PROVIDERS = [
  { value: 'LeadZolo', short: 'LZ', title: 'LeadZolo' },
  { value: 'iSpeedToLead', short: 'iSL', title: 'iSpeedToLead' },
  { value: 'PropertyLeads', short: 'PL', title: 'PropertyLeads' },
  { value: '__other', short: 'Other', title: 'Another vendor' },
];

function textInput(placeholder, label) {
  const input = document.createElement('input');
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  return input;
}

/** Ten digits, a leading US 1 dropped; '' for anything else. */
function tenDigits(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? d : '';
}

/** "(561) 555-0142" for a ten-digit number; anything else as given. */
function formatPhone(digits) {
  const d = String(digits ?? '').replace(/\D/g, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(digits ?? 'this contact');
}

/** A starting suggestion only; WDW applies the real rule when nothing is chosen. */
function suggestRole(fsbo, agent) {
  const ownerLabel = agent.listedBy === 'OWNER' || /\b(property )?owner\b/i.test(agent.name || '');
  if (fsbo === true) return !agent.brokerage && ownerLabel ? 'SELLER' : 'UNKNOWN';
  if (ownerLabel) return 'UNKNOWN';
  return agent.name || agent.brokerage ? 'LISTING_AGENT' : 'UNKNOWN';
}

/** The PPL line of the receipt, with a retry that marks PPL only. */
function pplNodes(result, pplChoice, rerender) {
  if (!pplChoice) return [];
  if (!result.ppl) {
    return [el('p', 'detail warn-text',
      'This WDW build did not record the PPL mark (it predates PPL labels). Update WDW, then mark it PPL from the property.')];
  }
  if (result.ppl.status === 'failed') {
    const retry = el('button', 'btn secondary', 'Retry PPL mark');
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      retry.textContent = 'Marking…';
      const response = await send({ type: 'ADD_PPL', payload: { propertyId: result.propertyId, ppl: pplChoice } });
      rerender(response && response.ok ? response.result : { status: 'failed', message: (response && response.message) || 'WDW did not answer.' });
    });
    return [el('p', 'detail warn-text', `Saved, but the PPL mark did not save: ${result.ppl.message}`), retry];
  }
  return [el('p', 'detail', result.ppl.message)];
}

/** The seller line of the receipt (D-151). */
function sellerNodes(result, pplChoice) {
  if (!pplChoice || (!pplChoice.sellerName && !pplChoice.sellerPhone)) return [];
  if (!('pplSeller' in result)) {
    return [el('p', 'detail warn-text',
      'This WDW build did not record the seller (it predates PPL sellers). Update WDW, or add the seller on the property.')];
  }
  if (!result.pplSeller) return [];
  if (result.pplSeller.status === 'failed') {
    return [el('p', 'detail warn-text', `Saved, but the seller did not save: ${result.pplSeller.message} Add them on the property.`)];
  }
  return [el('p', 'detail', result.pplSeller.message)];
}

/** What happened, and the one button that matters next. */
function showResult(result, wdwTabId, pplChoice = null) {
  const created = result.status === 'created';
  const nodes = [
    el('div', created ? 'banner ok' : 'banner ok', created ? '✓ Added to WDW' : '✓ Attached to the WDW record'),
    el('h1', null, result.address),
  ];
  // What happened to the Zillow link (D-156) — the reason this capture usually happens.
  const link = result.listingLink;
  if (link && link.status === 'filled') nodes.push(el('p', 'detail ok-text', 'Zillow link added to the record.'));
  if (link && link.status === 'replaced') nodes.push(el('p', 'detail', `Zillow link replaced. The old one was ${link.previous}`));
  if (link && link.status === 'kept') {
    nodes.push(el('p', 'detail warn-text', `The record kept its existing link (${link.previous}). This Zillow listing is saved under the property's listings.`));
  }
  nodes.push(...pplNodes(result, pplChoice, (ppl) => showResult({ ...result, ppl }, wdwTabId, pplChoice)));
  nodes.push(...sellerNodes(result, pplChoice));
  if (result.contactRoleReason) {
    nodes.push(el('p', 'detail', result.contactRole === 'UNKNOWN'
      ? `Contact saved with its role to review: ${result.contactRoleReason}`
      : result.contactRoleReason));
  }

  if (!created) {
    const matched = {
      LISTING_ID: 'Matched on the Zillow listing id.',
      LISTING_URL: 'Matched on the listing link.',
      ADDRESS: 'Matched on the address.',
      OPERATOR: 'Attached to the record you chose.',
    }[result.matchedOn];
    if (matched) nodes.push(el('p', 'detail', matched));
    nodes.push(el('p', 'detail', result.filled && result.filled.length
      ? `Filled in: ${result.filled.map((f) => FILLED_LABELS[f] || f).join(', ')}. Nothing you had already entered was changed.`
      : 'Nothing was overwritten — everything this listing says was already recorded.'));
    if (result.archived) {
      nodes.push(el('p', 'detail', 'Note: that property is archived in WDW.'));
    }
  } else if (result.textFallbackFields && result.textFallbackFields.length) {
    nodes.push(el('p', 'detail',
      `Read from the page text rather than its data: ${result.textFallbackFields.join(', ')}.`));
  }

  const open = el('button', 'btn', created ? 'Open in WDW' : 'Open existing property');
  open.addEventListener('click', async () => {
    await send({ type: 'OPEN', path: result.propertyPath, wdwTabId });
    window.close();
  });
  nodes.push(open);
  render(...nodes);
}

async function start() {
  const settings = await getSettings();
  // Version included because the one failure this extension has actually had in the field was
  // two copies of itself running at once — a fresh popup against a stale worker — and the
  // first question in that situation is which build you are looking at.
  target.textContent = `${settings.baseUrl.replace(/^https?:\/\//, '')} · v${chrome.runtime.getManifest().version}`;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    showError('No active tab to read.');
    return;
  }
  const onResults = isZillowResultsUrl(tab.url);
  if (!isZillowPropertyUrl(tab.url) && !onResults) {
    render(
      el('div', 'banner warn', 'This doesn\'t appear to be a Zillow page.'),
      el('p', 'detail', 'Open a listing to capture a property, or a sold search to pick comparable sales.'),
    );
    return;
  }

  render(el('p', 'status', onResults ? 'Reading the sales on this page…' : 'Reading the listing…'));
  const response = await send({ type: 'PREVIEW', tabId: tab.id });
  if (!response || !response.ok) {
    showError((response && response.message) || 'The page could not be read.', start);
    return;
  }

  // A results page whose loaded data does not cover what it is showing means the operator has
  // panned or zoomed since the page loaded — Zillow refetches the list without rewriting the
  // data the reader depends on. Refresh once and read again, which is the manual step this
  // removes (owner-reported 2026-09-12, D-126).
  if (response.capture.kind === 'RESULTS' && response.capture.missingFromState > 0) {
    render(
      el('p', 'status', 'Refreshing for the area you are viewing…'),
      el('p', 'detail', 'Zillow reloads its map without reloading its data, so the sales you '
        + 'can see are not in the page yet. One refresh and they will be.'),
    );
    const retried = await send({ type: 'RELOAD_PREVIEW', tabId: tab.id });
    if (retried && retried.ok && retried.capture.kind === 'RESULTS') {
      document.body.classList.add('wide');
      renderCompsView({
        body, el, render, send, showError, capture: retried.capture, close: () => window.close(),
      });
      return;
    }
    if (retried && STALE_WORKER.test(String(retried.message ?? ''))) {
      showError(retried.message, start);
      return;
    }
    // Chrome can withdraw the tab's one-click read permission across a reload. The page is
    // current now, so one more click reads it properly.
    if (retried && /would not let|activeTab/i.test(retried.message || '')) {
      render(
        el('div', 'banner warn', 'Page refreshed — click the W again'),
        el('p', 'detail', 'The map and its data are in step now.'),
      );
      return;
    }
  }

  // A results page is a list of comparable sales, not a property to capture.
  if (response.capture.kind === 'RESULTS') {
    document.body.classList.add('wide');
    renderCompsView({
      body, el, render, send, showError, capture: response.capture, close: () => window.close(),
    });
    return;
  }

  // Zillow left the previous listing's data behind (see D-112). Reload once and read again —
  // this is the refresh the operator would otherwise have to remember for every listing.
  if (response.capture.readFrom && response.capture.readFrom.staleState) {
    render(
      el('p', 'status', 'Refreshing the page…'),
      el('p', 'detail', 'Zillow kept the previous listing\'s data. One reload and it will be right.'),
    );
    const retried = await send({ type: 'RELOAD_PREVIEW', tabId: tab.id });
    if (retried && retried.ok) {
      showPreview(retried.capture);
      return;
    }
    // Chrome may hand back the tab's one-click read permission after a reload. That is not a
    // failure worth a red banner — the page is now fresh, so one more click reads it properly.
    if (retried && /would not let|activeTab/i.test(retried.message || '')) {
      render(
        el('div', 'banner warn', 'Page refreshed — click the W again'),
        el('p', 'detail', 'Zillow had kept the previous listing\'s data. The page is current now, '
          + 'and one more click reads it properly.'),
      );
      return;
    }
  }

  showPreview(response.capture);
}

start().catch((error) => showError(String(error && error.message ? error.message : error), start));
