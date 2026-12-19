/**
 * Reads the LeadZolo lead page the operator is looking at. Injected on click; returns a plain
 * object and leaves nothing behind.
 *
 * It reads, it does not interpret. A LeadZolo lead page is a grid of LABEL → VALUE rows
 * ("Owner Full Name  Jane Doe", "Skip Trace Phones  landline, 555…") plus a Contact card,
 * so the reader collects those pairs exactly as printed and WDW's `domain/leadCapture` decides
 * what they mean. Keeping the judgement out of here is deliberate: this file is the part that
 * breaks when LeadZolo changes its markup, and it should have as little to get wrong as possible.
 *
 * Three passes, each only filling what the one before missed:
 *   1. Known labels, found anywhere in the DOM (hidden tabs included — `textContent`, not
 *      `innerText`), with the value taken from the element beside the label.
 *   2. Any two-part row that looks like "label | value", for the fields we do not know yet.
 *   3. The visible page text, line by line: a known label followed by its value.
 *
 * It never clicks, never scrolls, never reveals anything the page is hiding behind a paywall or
 * a "show number" button — what it reads is what LeadZolo already put in the page.
 */
(() => {
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const squash = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

  // Every label the WDW side reads. Spelled the way LeadZolo spells them, run-together words and
  // all ("Fulladdress", "Howsoontosell", "Year Build") — `squash` makes the comparison blind to
  // spacing and case, so "Full Address" would match too.
  const KNOWN = [
    'Fulladdress', 'Full Address', 'Property Address', 'Address', 'Street', 'City', 'State', 'ZIP', 'Zip Code', 'County',
    'Owner Full Name', 'Owner Name', 'Owner Label', 'Mailing Address', 'Owner Mailing Address', 'Owner Type',
    'Property Class', 'Property Use', 'Propertytype', 'Property Type', 'Subdivision', 'Land Use', 'Legal Description',
    'Bedrooms', 'Bathrooms', 'Partial Bathrooms', 'Building Square Feet', 'Year Build', 'Year Built',
    'Lot Acres', 'Lot Square Feet', 'Latitude', 'Longitude', 'APN', 'Parcel Number',
    'Air Conditioning Type', 'Heating Type', 'Basement Type', 'Basement Square Feet', 'Fireplace', 'Pool',
    'Garage Type', 'Garage Square Feet', 'Deck Area', 'Patio Area', 'Porch Area',
    'Tax Assessed Improvement Value', 'Tax Assessed Land Value', 'Tax Assessed Value', 'Tax Assessment Year', 'Tax Amount',
    'Skip Trace Phones', 'Skip Trace Emails', 'Listed', 'Howsoontosell', 'Reasonforselling', 'Property Condition',
    'Absentee Owner', 'Cash Buyer', 'Death', 'Estimated Equity', 'Estimated Mortgage Balance',
    'Estimated Mortgage Payment', 'Estimated Value', 'Free Clear', 'High Equity', 'Inherited', 'Investor Buyer',
    'Last Sale Date', 'Last Sale Price', 'Lien', 'Pre Foreclosure', 'Private Lender', 'Quit Claim', 'Sheriffs Deed',
    'Lead ID',
  ];
  const known = new Set(KNOWN.map(squash));
  const isKnownLabel = (text) => known.has(squash(text));

  const fields = {};
  const found = { labels: 0, rows: 0, text: 0 };
  const setField = (label, value, pass) => {
    const l = clean(label).replace(/:$/, '');
    const v = clean(value);
    if (!l || !v || l.length > 60 || v.length > 2000) return;
    if (isKnownLabel(v) || squash(l) === squash(v)) return; // a label is not its own value
    if (Object.prototype.hasOwnProperty.call(fields, l)) return;
    fields[l] = v;
    found[pass] += 1;
  };

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH']);
  const elements = Array.from(document.body ? document.body.querySelectorAll('*') : [])
    .filter((node) => !SKIP.has(node.tagName.toUpperCase()));

  /** The element's own text: all of it when it has no child elements, else its bare text nodes. */
  const ownText = (node) => {
    if (node.childElementCount === 0) return clean(node.textContent);
    let text = '';
    for (const child of node.childNodes) if (child.nodeType === 3) text += child.textContent;
    return clean(text);
  };

  /**
   * Every separate piece of text under a node, in order. `textContent` runs neighbours together
   * ("jane.doe@example.comCopy"), and `innerText` depends on layout, so the pieces are read one text
   * node at a time.
   */
  const pieces = (node) => {
    const out = [];
    const walker = document.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const parent = t.parentElement;
      if (parent && SKIP.has(parent.tagName.toUpperCase())) continue;
      const text = clean(t.textContent);
      if (text) out.push(text);
    }
    return out;
  };

  /** The next sibling that has any text, skipping empty spacers and icons. */
  const nextWithText = (node) => {
    let sib = node.nextElementSibling;
    while (sib && !clean(sib.textContent)) sib = sib.nextElementSibling;
    return sib;
  };

  /**
   * The value beside a label: its sibling, or its parent's sibling, climbing at most three
   * levels. A candidate that STARTS with another known label is the next row, not this value.
   */
  const valueFor = (labelNode, label) => {
    // `<div>Owner Type <b>owner-occupied</b></div>`: the value is inside the label's own element.
    const whole = clean(labelNode.textContent);
    if (labelNode.childElementCount > 0 && whole.length > label.length && whole.startsWith(label)) {
      return whole.slice(label.length).trim();
    }
    let current = labelNode;
    for (let depth = 0; depth < 3 && current; depth += 1) {
      const sib = nextWithText(current);
      if (sib) {
        const parts = pieces(sib);
        // The next ROW, not this row's value: it opens with a label of its own.
        if (parts.length === 0 || isKnownLabel(parts[0])) return '';
        return clean(sib.textContent);
      }
      current = current.parentElement;
    }
    return '';
  };

  // --- pass 1: known labels -------------------------------------------------------------------
  for (const node of elements) {
    const text = ownText(node);
    if (!text || text.length > 60 || !isKnownLabel(text)) continue;
    setField(text, valueFor(node, text), 'labels');
  }

  // --- pass 2: any two-part "label | value" row -----------------------------------------------
  for (const node of elements) {
    if (node.childElementCount !== 2 || Object.keys(fields).length > 400) continue;
    const [a, b] = node.children;
    const labelParts = pieces(a);
    const valueParts = pieces(b);
    // A label is one piece of text; a value that opens with a label is a second row.
    if (labelParts.length !== 1 || valueParts.length === 0 || isKnownLabel(valueParts[0])) continue;
    const label = labelParts[0];
    const value = clean(b.textContent);
    if (!/^[A-Za-z][A-Za-z0-9 '’/&().,#-]{1,50}$/.test(label) || value.length > 600) continue;
    setField(label, value, 'rows');
  }

  // --- pass 3: visible text, "Label" then its value on the next line (or "Label: value") ------
  const lines = String((document.body && document.body.innerText) || '')
    .split('\n').map(clean).filter(Boolean);
  for (let i = 0; i < lines.length; i += 1) {
    const colon = lines[i].match(/^([^:]{2,40}):\s*(.+)$/);
    if (colon && isKnownLabel(colon[1])) { setField(colon[1], colon[2], 'text'); continue; }
    if (isKnownLabel(lines[i]) && lines[i + 1] && !isKnownLabel(lines[i + 1])) {
      setField(lines[i], lines[i + 1], 'text');
    }
  }

  // --- the Contact card: the number and email the seller submitted ----------------------------
  const PHONE = /(?:\+?1[\s.-]*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/;
  const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const contact = { name: '', phone: '', email: '', addressLines: [] };
  const heading = elements.find((node) => node.childElementCount === 0 && squash(node.textContent) === 'contact');
  if (heading) {
    let box = heading.parentElement;
    for (let depth = 0; box && depth < 5; depth += 1) {
      const text = pieces(box).join('\n');
      if (PHONE.test(text) || EMAIL.test(text)) break;
      box = box.parentElement;
    }
    if (box) {
      const tel = box.querySelector('a[href^="tel:"]');
      const mail = box.querySelector('a[href^="mailto:"]');
      const text = pieces(box).join('\n');
      contact.phone = clean(tel ? tel.getAttribute('href').slice(4) : (text.match(PHONE) || [''])[0]);
      contact.email = clean(mail ? mail.getAttribute('href').slice(7).split('?')[0] : (text.match(EMAIL) || [''])[0]);
      contact.addressLines = text.split('\n').map(clean).filter((line) => line
        && !/^(contact|copy|maps|↗\s*maps|call|text|email)$/i.test(line)
        && !PHONE.test(line.replace(/\s/g, '')) && !EMAIL.test(line)).slice(0, 4);
    }
  }
  const h1 = document.querySelector('h1, h2');
  const headingText = h1 ? clean(h1.textContent) : '';
  if (/^[A-Za-z][A-Za-z.'’-]*(\s+[A-Za-z][A-Za-z.'’-]*){1,3}$/.test(headingText)) contact.name = headingText;

  return {
    payloadVersion: 1,
    source: 'leadzolo',
    url: location.href,
    capturedAt: new Date().toISOString(),
    pageTitle: clean(document.title).slice(0, 200),
    fields,
    contact,
    readFrom: found,
  };
})();
