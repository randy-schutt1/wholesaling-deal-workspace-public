/**
 * The comparable-sales view of the popup: choose sales off a results page, send them to a
 * property.
 *
 * The four guards the owner asked for all live here, at the moment of choosing rather than
 * afterwards, because a comp is easiest to reject before it is in the set:
 *
 *   1. SIZE. Price per square foot is only comparable between houses of similar size — a small
 *      house sells for more per foot than a large one — so a sale more than 25% off the
 *      subject's footprint is flagged.
 *   2. DISTANCE, computed from the coordinates both records carry.
 *   3. AGE of the sale.
 *   4. BASIS. Nothing is assumed renovated. Each row can be marked while choosing, and
 *      anything left unmarked lands UNKNOWN, which supports no valuation at all.
 *
 * Nothing here decides anything: the selection is sent to WDW, which validates it, refuses
 * what it cannot use, and does the arithmetic.
 */

/** A sale further from the subject's size than this is flagged, not blocked. */
const SIZE_TOLERANCE = 0.25;
/** Sales older than this are flagged. Long enough for a thin market, short enough to matter. */
const STALE_MONTHS = 12;
/** Beyond this, "nearby" stops meaning much in most markets. */
const FAR_MILES = 1.5;

const EARTH_RADIUS_MILES = 3958.8;

function milesBetween(a, b) {
  if (!a || !b || !isFinite(a.latitude) || !isFinite(b.latitude)) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

function monthsSince(iso) {
  if (!iso) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  return Math.round((Date.now() - then.getTime()) / (30.44 * 86400000));
}

function money(value) {
  return typeof value === 'number' && isFinite(value)
    ? `$${Math.round(value).toLocaleString('en-US')}` : '';
}

/** Everything the row needs to describe itself, derived once. */
export function describeCandidate(candidate, subject) {
  const sqft = candidate.sqft;
  const price = candidate.salePrice;
  const ppsf = price && sqft ? price / sqft : null;
  const distance = milesBetween(
    subject && subject.latitude !== null ? { latitude: subject.latitude, longitude: subject.longitude } : null,
    candidate.latitude !== null ? { latitude: candidate.latitude, longitude: candidate.longitude } : null,
  );
  const months = monthsSince(candidate.saleDate);
  const subjectSqft = subject ? subject.sqft : null;
  const sizeDelta = sqft && subjectSqft ? (sqft - subjectSqft) / subjectSqft : null;

  const flags = [];
  if (!price) flags.push('no sale price — cannot be used');
  if (!sqft) flags.push('no sqft — no price per sqft');
  if (sizeDelta !== null && Math.abs(sizeDelta) > SIZE_TOLERANCE) {
    flags.push(`${Math.round(Math.abs(sizeDelta) * 100)}% ${sizeDelta > 0 ? 'larger' : 'smaller'}`);
  }
  if (months !== null && months > STALE_MONTHS) flags.push(`sold ${months} months ago`);
  if (distance !== null && distance > FAR_MILES) flags.push(`${distance} mi away`);
  if (candidate.status && !/SOLD/i.test(candidate.status)) {
    flags.push(`${candidate.status.replace(/_/g, ' ').toLowerCase()} — not a sale`);
  }

  return {
    ppsf,
    distance,
    months,
    flags,
    usable: !!price,
    /** Pre-check only clean, sold comparables. Everything else is a deliberate click. */
    recommended: !!price && !!sqft && flags.length === 0,
  };
}

/** Build the comps view into `body`. Returns nothing; it owns the DOM it is given. */
export function renderCompsView({ body, el, render, send, capture, close, showError }) {
  const candidates = capture.candidates ?? [];
  let subjects = [];
  let subject = null;
  /**
   * Sales outside the map rectangle are hidden until asked for.
   *
   * The page's data holds the search the page was LOADED with, not the one you are looking at
   * after panning and zooming — so without this the list offers houses miles from the
   * neighbourhood on screen. Hidden rather than dropped: a sale just off the edge can still be
   * the right comparable, and the operator can say so.
   */
  let showOutsideView = false;
  const chosen = new Map(); // sourceId/url -> { candidate, basis }

  const keyOf = (c) => c.sourceId || c.url || c.address.street;

  function paint() {
    const nodes = [];

    const picker = el('div', 'subject-picker');
    picker.appendChild(el('label', 'muted', 'Comps go to'));
    const select = document.createElement('select');
    select.className = 'subject-select';
    for (const s of subjects) {
      const option = document.createElement('option');
      option.value = s.id;
      option.textContent = [s.address, s.city].filter(Boolean).join(', ')
        + (s.sqft ? ` · ${s.sqft.toLocaleString('en-US')} sqft` : ' · no sqft');
      if (subject && s.id === subject.id) option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      subject = subjects.find((s) => s.id === select.value) ?? null;
      paint();
    });
    picker.appendChild(select);
    nodes.push(picker);

    if (subject && !subject.sqft) {
      nodes.push(el('p', 'banner bad',
        'That property has no square footage recorded, so comps cannot produce an ARV for it. '
        + 'Add the sqft in WDW first.'));
    }

    const all = candidates.map((c) => ({ c, d: describeCandidate(c, subject) }));
    // Nearest first: the whole judgement is "is this the same kind of house near mine", and an
    // unmeasurable distance sorts last rather than pretending to be close.
    all.sort((a, b) => {
      const da = a.d.distance === null ? Infinity : a.d.distance;
      const db = b.d.distance === null ? Infinity : b.d.distance;
      return da - db;
    });
    /**
     * On screen means: the page's own list is showing it.
     *
     * That beats the map rectangle whenever the list could be read, because it is the page's
     * own answer rather than our arithmetic on a coordinate — and it is right even for a home
     * whose card carries no coordinates at all. The rectangle stays as the fallback for a page
     * whose list we could not read.
     */
    const knowsWhatIsRendered = (capture.renderedCount ?? 0) > 0;
    const isShowing = (c) => (knowsWhatIsRendered ? c.onPage !== false : c.inView !== false);
    const hidden = all.filter((x) => !isShowing(x.c)).length;
    const described = showOutsideView ? all : all.filter((x) => isShowing(x.c));
    const usable = described.filter((x) => x.d.usable);

    nodes.push(el('p', 'muted',
      `${usable.length} sale${usable.length === 1 ? '' : 's'} in the map you are viewing`
      + (described.length > usable.length ? ` · ${described.length - usable.length} without a price` : '')));

    if (hidden > 0) {
      const toggle = el('button', 'link',
        showOutsideView
          ? `Hide the ${hidden} outside this map`
          : `${hidden} more outside the map you are viewing — show them`);
      toggle.addEventListener('click', () => { showOutsideView = !showOutsideView; paint(); });
      nodes.push(toggle);
      if (!showOutsideView) {
        nodes.push(el('p', 'detail',
          'Zillow keeps the results the page first loaded with, so panning or zooming leaves '
          + 'stale ones behind. Those are the ones held back.'));
      }
    }

    if (usable.length > 0) {
      const bar = el('div', 'row');
      const selectClean = el('button', 'link', 'Select the clean ones');
      selectClean.addEventListener('click', () => {
        for (const { c, d } of described) {
          if (d.recommended && isShowing(c)) chosen.set(keyOf(c), { candidate: c, basis: 'UNKNOWN' });
        }
        paint();
      });
      const none = el('button', 'link', 'Clear');
      none.addEventListener('click', () => { chosen.clear(); paint(); });
      bar.append(selectClean, none);
      nodes.push(bar);
    }

    const list = el('div', 'comp-list');
    for (const { c, d } of described) {
      const key = keyOf(c);
      const picked = chosen.get(key);
      const row = el('div', `comp-row${picked ? ' picked' : ''}${d.usable ? '' : ' unusable'}`);

      const head = el('label', 'comp-head');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !!picked;
      box.disabled = !d.usable;
      box.addEventListener('change', () => {
        if (box.checked) chosen.set(key, { candidate: c, basis: picked ? picked.basis : 'UNKNOWN' });
        else chosen.delete(key);
        paint();
      });
      head.appendChild(box);
      const title = el('span', 'comp-title');
      title.appendChild(el('span', 'comp-street', c.address.street || '(no address)'));
      title.appendChild(el('span', 'comp-price', money(c.salePrice) || 'no price'));
      head.appendChild(title);
      row.appendChild(head);

      if (!isShowing(c)) row.appendChild(el('div', 'comp-flag', '⚠ not in the list you are viewing'));

      const facts = [
        c.sqft ? `${c.sqft.toLocaleString('en-US')} sqft` : '',
        d.ppsf ? `$${Math.round(d.ppsf)}/sqft` : '',
        d.months !== null ? `sold ${d.months === 0 ? 'this month' : `${d.months} mo ago`}` : '',
        d.distance !== null ? `${d.distance} mi` : '',
      ].filter(Boolean).join(' · ');
      if (facts) row.appendChild(el('div', 'comp-facts', facts));
      for (const flag of d.flags) row.appendChild(el('div', 'comp-flag', `⚠ ${flag}`));

      if (d.usable) {
        const basisRow = el('div', 'basis-row');
        for (const [value, label, hint] of [
          ['RENOVATED', 'Renovated', 'Supports the after-repair value'],
          ['AS_IS', 'As-is', 'Supports the as-is value'],
          ['UNKNOWN', '?', 'Supports neither until you decide'],
        ]) {
          const button = el('button', 'basis-btn', label);
          button.type = 'button';
          button.title = hint;
          const active = picked ? picked.basis === value : value === 'UNKNOWN';
          if (active && picked) button.classList.add('active');
          button.addEventListener('click', () => {
            chosen.set(key, { candidate: c, basis: value });
            paint();
          });
          basisRow.appendChild(button);
        }
        row.appendChild(basisRow);
      }
      list.appendChild(row);
    }
    nodes.push(list);

    const count = chosen.size;
    const add = el('button', 'btn', count === 0
      ? 'Choose the comps to add'
      : `Add ${count} comp${count === 1 ? '' : 's'} to WDW`);
    add.disabled = count === 0 || !subject;
    add.addEventListener('click', async () => {
      add.disabled = true;
      add.textContent = 'Adding…';
      const response = await send({
        type: 'INGEST_COMPS',
        payload: {
          payloadVersion: 1,
          capturedAt: new Date().toISOString(),
          extensionVersion: chrome.runtime.getManifest().version,
          subjectPropertyId: subject.id,
          comps: [...chosen.values()].map(({ candidate, basis }) => ({ ...candidate, basis })),
        },
      });
      if (!response || !response.ok) {
        showError((response && response.message) || 'WDW did not answer.', paint);
        return;
      }
      showResult(response.result, response.wdwTabId);
    });
    nodes.push(add);
    render(...nodes);
  }

  function showResult(result, wdwTabId) {
    const nodes = [
      el('div', 'banner ok', `✓ ${result.added} comp${result.added === 1 ? '' : 's'} added`),
      el('h1', null, result.subjectAddress),
    ];
    if (result.duplicates > 0) {
      nodes.push(el('p', 'detail', `${result.duplicates} were already on the property and were left alone.`));
    }
    if (result.refused > 0) {
      nodes.push(el('p', 'detail', `${result.refused} had no address or no sale price and could not be used.`));
    }
    if (result.arv.awaitingClassification) {
      nodes.push(el('p', 'detail',
        'None is marked renovated yet, so the ARV has not moved. Open each comp in WDW, look at '
        + 'the photos, and mark the ones that sold renovated — that is what feeds the ARV.'));
    } else if (result.arv.valueCents !== null) {
      nodes.push(el('p', 'detail',
        `ARV from ${result.arv.renovatedCount} renovated comp${result.arv.renovatedCount === 1 ? '' : 's'}: `
        + `${money(result.arv.valueCents / 100)} (median $${Math.round((result.arv.medianPpsfCents ?? 0) / 100)}/sqft).`));
    }
    const open = el('button', 'btn', 'Open in WDW');
    open.addEventListener('click', async () => {
      await send({ type: 'OPEN', path: `#/properties/${result.subjectPropertyId}`, wdwTabId });
      close();
    });
    nodes.push(open);
    render(...nodes);
  }

  render(el('p', 'status', 'Reading the sales on this page…'));
  void (async () => {
    const response = await send({ type: 'SUBJECTS' });
    if (!response || !response.ok) {
      showError((response && response.message) || 'WDW did not answer.', null);
      return;
    }
    subjects = response.subjects ?? [];
    if (subjects.length === 0) {
      render(
        el('div', 'banner warn', 'No properties in WDW yet'),
        el('p', 'detail', 'Capture a property first — comps have to belong to something.'),
      );
      return;
    }
    subject = subjects[0];
    paint();
  })();

  return body;
}
