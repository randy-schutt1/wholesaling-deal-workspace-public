/**
 * The popup: read the LeadZolo lead, show what was read, send it on one click.
 *
 * The preview is a courtesy, not the judgement — WDW's `domain/leadCapture` decides what the
 * page means. So this file only picks out enough to let the operator recognise the lead and see
 * which numbers will be withheld as do-not-call, before anything is saved.
 *
 * Everything rendered goes in as text, never markup: these values come off a web page.
 */

import { STALE_WORKER, getSettings } from './lib/settings.js';

const body = document.getElementById('body');
const target = document.getElementById('target');

document.getElementById('settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function render(...nodes) { body.replaceChildren(...nodes); }

function send(message) { return chrome.runtime.sendMessage(message); }

function retryButton(onRetry) {
  const retry = el('button', 'btn secondary', 'Try again');
  retry.addEventListener('click', onRetry);
  return retry;
}

function showError(message, onRetry) {
  if (STALE_WORKER.test(String(message ?? ''))) {
    render(
      el('div', 'banner warn', 'The extension needs restarting'),
      el('p', 'detail', 'Open chrome://extensions, switch "LeadZolo → WDW" OFF and then ON, and try again.'),
      ...(onRetry ? [retryButton(onRetry)] : []),
    );
    return;
  }
  render(el('div', 'banner bad', message), ...(onRetry ? [retryButton(onRetry)] : []));
}

/** Look a label up the way WDW does: blind to spacing and case. */
function fieldReader(fields) {
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const map = new Map(Object.entries(fields || {}).map(([k, v]) => [squash(k), v]));
  return (...labels) => {
    for (const label of labels) {
      const v = map.get(squash(label));
      if (v) return v;
    }
    return '';
  };
}

function digits(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}

function formatPhone(d) {
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d;
}

/** The numbers, in the order WDW will offer them, each marked kept or withheld. */
function previewPhones(capture, field) {
  const out = [];
  const submitted = digits(capture.contact && capture.contact.phone);
  if (submitted.length === 10) out.push({ number: submitted, kind: 'lead form', dnc: false });
  for (const entry of field('Skip Trace Phones').split(/[;\n]+/)) {
    const number = digits((entry.replace(/\[[^\]]*\]/g, ' ').match(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/) || [''])[0]);
    if (number.length !== 10 || out.some((p) => p.number === number)) continue;
    const kind = (entry.match(/\b(mobile|cell|wireless|landline|voip|home|work)\b/i) || ['', ''])[1].toLowerCase();
    out.push({ number, kind, dnc: /\bDNC\b/i.test(entry) });
  }
  return out;
}

function money(raw) {
  const n = Number(String(raw ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? `$${Math.round(n).toLocaleString('en-US')}` : '';
}

function showPreview(capture) {
  const field = fieldReader(capture.fields);
  const contact = capture.contact || {};
  const address = field('Fulladdress', 'Full Address', 'Property Address')
    || (contact.addressLines || []).slice(0, 2).join(', ');

  if (!address) {
    const count = Object.keys(capture.fields || {}).length;
    render(
      el('div', 'banner warn', 'No lead address found on this page.'),
      el('p', 'detail', count > 0
        ? `Read ${count} labelled values but none of them was the property address. Open the lead's own detail page (the one with Fulladdress and Skip Trace Phones) and try again.`
        : 'This does not look like a LeadZolo lead page. Open a lead\'s detail page and click the extension again.'),
      copyButton(capture),
    );
    return;
  }

  const nodes = [el('h1', null, address)];
  const owner = field('Owner Full Name', 'Owner Name') || contact.name;
  if (owner) nodes.push(el('p', 'locality', `Owner: ${owner}${field('Owner Type') ? ` · ${field('Owner Type')}` : ''}`));

  const chips = el('div', 'facts');
  const chip = (text, cls) => { if (text) chips.appendChild(el('span', cls ? `chip ${cls}` : 'chip', text)); };
  chip(field('Reasonforselling', 'Reason For Selling'), 'motive');
  chip(field('Howsoontosell') ? `Sell: ${field('Howsoontosell')}` : '', 'motive');
  chip(field('Bedrooms') ? `${field('Bedrooms')} bd` : '');
  chip(field('Bathrooms') ? `${field('Bathrooms')} ba` : '');
  chip(field('Building Square Feet') ? `${Number(field('Building Square Feet')).toLocaleString('en-US')} sqft` : '');
  chip(field('Year Build', 'Year Built') ? `Built ${field('Year Build', 'Year Built')}` : '');
  chip(money(field('Estimated Value')) ? `Est. value ${money(field('Estimated Value'))}` : '');
  chip(money(field('Estimated Mortgage Balance')) ? `Mortgage ~${money(field('Estimated Mortgage Balance'))}` : '');
  if (chips.childElementCount > 0) nodes.push(chips);

  const phones = previewPhones(capture, field);
  if (phones.length > 0) {
    const list = el('ul', 'phones');
    for (const p of phones) {
      const li = el('li', p.dnc ? 'withheld' : '');
      li.append(el('span', null, formatPhone(p.number)), el('span', 'kind', p.dnc ? `${p.kind} · DNC — withheld` : p.kind));
      list.appendChild(li);
    }
    nodes.push(list);
  } else {
    nodes.push(el('p', 'detail', 'No phone number was readable on this page.'));
  }

  const add = el('button', 'btn', 'Send to WDW');
  nodes.push(add, copyButton(capture));
  add.addEventListener('click', async () => {
    add.disabled = true;
    add.textContent = 'Sending…';
    const response = await send({ type: 'INGEST', payload: capture });
    if (!response || !response.ok) {
      showError((response && response.message) || 'WDW did not answer.', () => showPreview(capture));
      return;
    }
    showResult(response.result, response.wdwTabId);
  });
  render(...nodes);
}

/**
 * Copy exactly what was read. LeadZolo's markup is the part of this that will change; when a
 * field comes through blank, this is the evidence that says whether the reader missed it.
 */
function copyButton(capture) {
  const button = el('button', 'link', 'Copy what was read');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(capture, null, 2));
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Could not copy';
    }
  });
  return button;
}

function showResult(result, wdwTabId) {
  const created = result.status === 'created';
  const nodes = [
    el('div', created ? 'banner ok' : 'banner warn', created ? '✓ Lead added to WDW' : 'Already in WDW — updated'),
    el('h1', null, result.address),
  ];
  if (!created) {
    const matched = { APN: 'Matched on the parcel number.', ADDRESS: 'Matched on the address.' }[result.matchedOn];
    if (matched) nodes.push(el('p', 'detail', matched));
    nodes.push(el('p', 'detail', 'Blanks were filled and new numbers added; nothing you had entered was changed.'));
    if (result.archived) nodes.push(el('p', 'detail', 'Note: that property is archived in WDW.'));
  }
  const phoneLine = [
    `${result.phonesKept} number${result.phonesKept === 1 ? '' : 's'} on the seller`,
    result.phonesWithheld ? `${result.phonesWithheld} DNC withheld` : '',
    result.phonesOverflow ? `${result.phonesOverflow} more on the lead source` : '',
  ].filter(Boolean).join(' · ');
  nodes.push(el('p', 'detail', phoneLine));

  const open = el('button', 'btn', created ? 'Open in WDW' : 'Open the property');
  open.addEventListener('click', async () => {
    await send({ type: 'OPEN', path: result.propertyPath, wdwTabId });
    window.close();
  });
  nodes.push(open);
  render(...nodes);
}

async function start() {
  const settings = await getSettings();
  target.textContent = `${settings.baseUrl.replace(/^https?:\/\//, '')} · v${chrome.runtime.getManifest().version}`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !/^https?:/i.test(tab.url || '')) {
    showError('Open a LeadZolo lead page, then click the extension.');
    return;
  }
  render(el('p', 'status', 'Reading the lead…'));
  const response = await send({ type: 'PREVIEW', tabId: tab.id });
  if (!response || !response.ok) {
    showError((response && response.message) || 'The page could not be read.', start);
    return;
  }
  showPreview(response.capture);
}

start().catch((error) => showError(String(error && error.message ? error.message : error), start));
