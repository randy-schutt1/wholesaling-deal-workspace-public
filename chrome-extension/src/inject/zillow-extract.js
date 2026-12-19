/**
 * Read the Zillow listing page the operator is looking at.
 *
 * Injected into the page's own JavaScript world by `background.js`, on demand, when the
 * operator clicks the extension. It reads what the page has already loaded and returns it.
 * It makes no network request, follows no link, touches no other page, and changes nothing.
 *
 * A classic script, not a module, because that is what `chrome.scripting.executeScript({files})`
 * runs — and the value of its last expression is what the call returns. It also parks the
 * extractor on `globalThis.__wdwZillowExtract` so the unit tests can call it against fixture
 * HTML instead of a live page.
 *
 * RELIABILITY IS THE WHOLE POINT HERE. Portal markup changes without notice, so nothing below
 * depends on a generated class name, and every fact is looked for in four places, strongest
 * first:
 *
 *   1. The page's own JSON state (`__NEXT_DATA__`, Zillow's client cache, embedded JSON). This
 *      is the data Zillow's own UI renders from, so it is both the richest and the most stable.
 *      It is found by SEARCHING for an object that carries a `zpid` rather than by walking a
 *      fixed path, because the path moves and the shape does not.
 *   2. JSON-LD (`schema.org`), which Zillow publishes for search engines and therefore keeps
 *      stable on purpose.
 *   3. The URL, which carries the full address and the zpid in the path.
 *   4. The visible text, pattern-matched — and, failing everything, the text itself is sent to
 *      WDW, which runs the same parser the paste-a-listing flow uses.
 *
 * Missing optional fields are NEVER an error. Address plus link is a usable lead.
 */
(function () {
  'use strict';

  /** Contract version. WDW reads it; see `src/domain/listingCapture.ts`. */
  var PAYLOAD_VERSION = 1;
  /** How much visible text to send as the fallback for WDW's own text parser. */
  var MAX_PAGE_TEXT = 40000;
  /** Walk limits, so a huge state blob can never hang the click. */
  var MAX_NODES = 1500000;
  var MAX_DEPTH = 24;

  // -------------------------------------------------------------------------
  // Small readers
  // -------------------------------------------------------------------------

  function isObject(v) { return v !== null && typeof v === 'object'; }

  function firstNumber(/* ...values */) {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'number' && isFinite(v) && v !== 0) return v;
      if (typeof v === 'string') {
        var cleaned = v.replace(/[$,\s]/g, '');
        var m = cleaned.match(/-?\d+(\.\d+)?/);
        if (m) {
          var n = Number(m[0]);
          if (isFinite(n) && n !== 0) return n;
        }
      }
    }
    return null;
  }

  function firstString(/* ...values */) {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && isFinite(v)) return String(v);
    }
    return '';
  }

  /** Parse JSON without ever throwing into the caller. */
  function safeJson(text) {
    if (typeof text !== 'string' || text.length < 2) return null;
    try { return JSON.parse(text); } catch { return null; }
  }

  // -------------------------------------------------------------------------
  // 1. The page's JSON state
  // -------------------------------------------------------------------------

  /**
   * Every JSON object the page has inlined, plus anything parseable nested inside it as a
   * string. Zillow stores its property cache as JSON-inside-JSON (`gdpClientCache`), so a
   * single parse pass is not enough.
   */
  function collectJsonRoots(doc) {
    var roots = [];
    var scripts = doc.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i++) {
      var el = scripts[i];
      var type = (el.getAttribute('type') || '').toLowerCase();
      var isJson = type.indexOf('json') !== -1;
      var isNextData = el.id === '__NEXT_DATA__';
      if (!isJson && !isNextData) continue;
      var parsed = safeJson(el.textContent || '');
      if (parsed) roots.push(parsed);
    }
    // Some builds hang the same cache off a global instead of a script tag.
    try {
      var globals = ['__NEXT_DATA__', '__INITIAL_STATE__', '__PRELOADED_STATE__'];
      for (var g = 0; g < globals.length; g++) {
        var value = globalThis[globals[g]];
        if (isObject(value)) roots.push(value);
      }
    } catch { /* a sealed global is not an error */ }
    return roots;
  }

  /**
   * Walk every collected root looking for the object that describes THIS property.
   *
   * Candidates are objects carrying a `zpid`. The winner is the one with the most of the
   * fields we actually want — the page holds trimmed copies of the same property (map pins,
   * "similar homes"), and the richest object is the full one.
   */
  /** Letters and digits only, for comparing an address to the one in the URL slug. */
  function streetKey(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  /**
   * Could this object's street be the one the URL names?
   *
   * The slug is the whole address run together — `3433-Beech-Grove-Rd-Memphis-TN-38118` — so a
   * matching street is its prefix. Failing that, the house NUMBER has to agree: portals and
   * their own slugs disagree about `Rd` versus `Road` often enough that a strict compare would
   * throw away good data, but they never disagree about the number.
   */
  function couldBeSameStreet(street, slug) {
    var a = streetKey(street);
    var b = streetKey(slug);
    if (!a || !b) return true; // nothing here contradicts anything
    if (b.indexOf(a) === 0) return true;
    var na = a.split(' ')[0];
    var nb = b.split(' ')[0];
    if (/^\d+$/.test(na) && /^\d+$/.test(nb)) return na === nb;
    return false;
  }

  /**
   * Find the object describing THIS page — and refuse to return one describing any other.
   *
   * Zillow is a single-page app. Clicking from one listing to the next swaps the URL and the
   * visible page, but `__NEXT_DATA__` is written at page LOAD and keeps the property you were
   * looking at before. A reader that simply takes the richest property object in the page state
   * therefore returns the previous house — with total confidence, a real address, and a real
   * price. That is the worst failure this whole system can produce: a lead you would call about
   * the wrong property. (Owner-reported 2026-09-12, D-112.)
   *
   * So identity is a GATE, not a score. The zpid in the URL is what says which listing is on
   * screen, and an object that does not carry it is not eligible however rich it is. Richness
   * only chooses between objects that are already the right house — the page also carries
   * trimmed copies of it for maps and carousels.
   *
   * Returns the object plus a count of the candidates rejected, which is how the caller knows
   * the page state was stale rather than absent.
   */
  function findPropertyObject(roots, zpidFromUrl, slug) {
    var best = null;
    var bestScore = -1;
    var rejected = 0;
    var nodes = 0;
    var done = false;
    var KEYS = [
      'streetAddress', 'city', 'state', 'zipcode', 'price', 'bedrooms', 'bathrooms',
      'livingArea', 'yearBuilt', 'homeType', 'homeStatus', 'description', 'priceHistory',
      'attributionInfo', 'resoFacts', 'zestimate', 'latitude', 'longitude', 'daysOnZillow',
      // The shorter spellings the same page uses in its card/list data.
      'beds', 'baths', 'area', 'statusType', 'unformattedPrice', 'livingAreaValue',
    ];

    function score(obj) {
      var s = 0;
      for (var i = 0; i < KEYS.length; i++) {
        var v = obj[KEYS[i]];
        if (v !== undefined && v !== null && v !== '') s += 1;
      }
      return s;
    }

    function streetOf(obj) {
      return firstString(obj.streetAddress, obj.address && obj.address.streetAddress);
    }

    /** The gate. Nothing that fails this may describe the page, at any score. */
    function isThisProperty(obj) {
      var street = streetOf(obj);
      if (zpidFromUrl) {
        if (String(obj.zpid) !== String(zpidFromUrl)) return false;
        return couldBeSameStreet(street, slug);
      }
      // No zpid in the URL to identify the page by, so the address has to do it — and it has
      // to actually be there. An object with no address proves nothing about which house it is.
      return !!street && couldBeSameStreet(street, slug);
    }

    function walk(node, depth) {
      if (done || nodes++ > MAX_NODES || depth > MAX_DEPTH || !isObject(node)) return;
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) walk(node[i], depth + 1);
        return;
      }
      if (node.zpid !== undefined && node.zpid !== null) {
        if (isThisProperty(node)) {
          var s = score(node);
          if (s > bestScore) { bestScore = s; best = node; }
          // Address, price and beds together mean the full record, not a map pin. Stop.
          if (streetOf(node) && firstNumber(node.price, node.unformattedPrice) !== null
              && firstNumber(node.bedrooms, node.beds) !== null) done = true;
        } else {
          rejected++;
        }
      }
      for (var key in node) {
        if (done) return;
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        var value = node[key];
        // JSON-inside-JSON: Zillow's client cache is a map of stringified property payloads.
        if (typeof value === 'string' && value.length > 40 && value.charAt(0) === '{') {
          var inner = safeJson(value);
          if (inner) { walk(inner, depth + 1); continue; }
        }
        walk(value, depth + 1);
      }
    }

    for (var r = 0; r < roots.length; r++) walk(roots[r], 0);
    return { property: bestScore > 0 ? best : null, rejected: rejected };
  }

  // -------------------------------------------------------------------------
  // 2. JSON-LD
  // -------------------------------------------------------------------------

  /** The schema.org blocks, flattened — Zillow publishes a residence and an offer. */
  function collectJsonLd(doc) {
    var out = [];
    var blocks = doc.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < blocks.length; i++) {
      var parsed = safeJson(blocks[i].textContent || '');
      if (!parsed) continue;
      var list = Array.isArray(parsed) ? parsed : [parsed];
      for (var j = 0; j < list.length; j++) {
        if (isObject(list[j])) {
          out.push(list[j]);
          if (isObject(list[j]['@graph'])) out.push(list[j]['@graph']);
          if (Array.isArray(list[j]['@graph'])) out = out.concat(list[j]['@graph']);
        }
      }
    }
    return out;
  }

  function fromJsonLd(blocks) {
    var found = {
      street: '', city: '', state: '', zip: '', price: null, sqft: null, beds: null,
      baths: null, yearBuilt: null, latitude: null, longitude: null, description: '',
    };
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var address = isObject(b.address) ? b.address : null;
      if (address) {
        found.street = found.street || firstString(address.streetAddress);
        found.city = found.city || firstString(address.addressLocality);
        found.state = found.state || firstString(address.addressRegion);
        found.zip = found.zip || firstString(address.postalCode);
      }
      var offers = isObject(b.offers) ? b.offers : null;
      if (offers) found.price = found.price || firstNumber(offers.price);
      found.price = found.price || firstNumber(b.price);
      var floor = isObject(b.floorSize) ? b.floorSize : null;
      if (floor) found.sqft = found.sqft || firstNumber(floor.value);
      found.beds = found.beds || firstNumber(b.numberOfBedrooms, b.numberOfRooms);
      found.baths = found.baths || firstNumber(b.numberOfBathroomsTotal, b.numberOfBathrooms);
      found.yearBuilt = found.yearBuilt || firstNumber(b.yearBuilt);
      var geo = isObject(b.geo) ? b.geo : null;
      if (geo) {
        found.latitude = found.latitude || firstNumber(geo.latitude);
        found.longitude = found.longitude || firstNumber(geo.longitude);
      }
      if (!found.description && typeof b.description === 'string') found.description = b.description;
    }
    return found;
  }

  // -------------------------------------------------------------------------
  // 3. The URL
  // -------------------------------------------------------------------------

  /** `/homedetails/123-Main-St-Lake-Worth-FL-33461/12345678_zpid/` → parts. */
  function fromUrl(href) {
    var out = { zpid: '', slug: '', state: '', zip: '' };
    var path = '';
    try { path = decodeURIComponent(new URL(href).pathname); } catch { path = String(href || ''); }
    var zpid = path.match(/\/(\d+)_zpid/);
    if (zpid) out.zpid = zpid[1];
    var slug = path.match(/\/homedetails\/([^/]+?)\/\d+_zpid/);
    if (slug) {
      out.slug = slug[1];
      var tokens = slug[1].split('-');
      var last = tokens[tokens.length - 1];
      var prev = tokens[tokens.length - 2];
      if (/^\d{5}$/.test(last)) out.zip = last;
      if (/^[A-Za-z]{2}$/.test(prev || '')) out.state = (prev || '').toUpperCase();
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // 4. Visible text
  // -------------------------------------------------------------------------

  /**
   * The page's visible text, trimmed of the navigation chrome Zillow repeats everywhere.
   * Sent to WDW as the last-resort source for any fact the structured reads missed.
   */
  function pageText(doc) {
    var body = doc.body;
    var text = (body && (body.innerText || body.textContent)) || '';
    return text.replace(/\n{3,}/g, '\n\n').slice(0, MAX_PAGE_TEXT);
  }

  /** "123 Main St, Lake Worth, FL 33461 | Zillow" → the address half. */
  function addressFromTitle(doc) {
    var title = (doc.title || '').split('|')[0].trim();
    var m = title.match(/^(.+?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5})/);
    if (!m) return null;
    return { street: m[1].trim(), city: m[2].trim(), state: m[3].toUpperCase(), zip: m[4] };
  }

  function priceFromText(text) {
    // The headline price: the first five-or-more-digit dollar figure that is not a monthly
    // payment estimate. Zestimates and "est. payment" figures come after it on the page.
    var m = text.match(/\$\s?(\d{2,3}(?:,\d{3})+|\d{5,})(?!\s*\/\s*mo)/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  }

  // -------------------------------------------------------------------------
  // Assembly
  // -------------------------------------------------------------------------

  /** Acres → square feet, so lot size is always one unit by the time WDW sees it. */
  function lotSizeSqft(property) {
    if (!property) return null;
    var direct = firstNumber(property.lotSize);
    var value = firstNumber(property.lotAreaValue);
    var units = firstString(property.lotAreaUnits, property.lotAreaUnit).toLowerCase();
    if (value !== null && units.indexOf('acre') === 0) return Math.round(value * 43560);
    if (value !== null && units) return Math.round(value);
    if (direct !== null) return Math.round(direct);
    var reso = isObject(property.resoFacts) ? property.resoFacts : null;
    if (reso) {
      var resoValue = firstNumber(reso.lotSize);
      if (resoValue !== null) return Math.round(resoValue);
    }
    return null;
  }

  function daysOnMarket(property) {
    if (!property) return null;
    var direct = firstNumber(property.daysOnZillow);
    if (direct !== null) return Math.round(direct);
    var reso = isObject(property.resoFacts) ? property.resoFacts : null;
    if (reso) {
      var resoDays = firstNumber(reso.daysOnZillow, reso.daysOnMarket);
      if (resoDays !== null) return Math.round(resoDays);
    }
    // `timeOnZillow` arrives as milliseconds, or as prose like "37 days".
    var raw = property.timeOnZillow;
    if (typeof raw === 'number' && raw > 86400000) return Math.round(raw / 86400000);
    if (typeof raw === 'string') {
      var days = raw.match(/(\d+)\s*day/i);
      if (days) return Number(days[1]);
      var n = Number(raw);
      if (isFinite(n) && n > 86400000) return Math.round(n / 86400000);
    }
    return null;
  }

  /**
   * Who to call. Zillow names the listing agent and their brokerage in `attributionInfo`;
   * for-sale-by-owner listings name the owner instead, which is equally who you call.
   */
  function readAgent(property, text) {
    var info = property && isObject(property.attributionInfo) ? property.attributionInfo : {};
    var agent = {
      name: firstString(info.agentName, info.listingAgentName, info.trueStatus),
      brokerage: firstString(info.brokerName, info.brokerageName, info.mlsName),
      phone: firstString(info.agentPhoneNumber, info.brokerPhoneNumber, info.listingAgentPhone),
      email: firstString(info.agentEmail, info.listingAgentEmail),
      listedBy: readListedBy(property, info, text),
    };
    if (agent.name || agent.phone || agent.brokerage) return agent;
    // Nothing structured: let the visible text answer. WDW's own parser runs over the page
    // text too, so this only has to catch the common "Listed by: Name, Brokerage Phone" line.
    var m = text.match(/Listed by[:\s]+([^\n,]{3,60})(?:,\s*([^\n]{2,80}))?/i);
    if (m) {
      return {
        name: (m[1] || '').trim(),
        brokerage: (m[2] || '').trim(),
        phone: '',
        email: '',
        listedBy: readListedBy(property, info, text),
      };
    }
    return { name: '', brokerage: '', phone: '', email: '', listedBy: '' };
  }

  /**
   * What the page itself says about WHO the contact is — a hint, never a verdict (D-150). WDW
   * decides the role; this only reports an explicit label: Zillow's own "listed by owner" flag,
   * or a "Listed by (property) owner" line. Saying nothing is the honest default.
   */
  function readListedBy(property, info, text) {
    if (property && property.isListedByOwner === true) return 'OWNER';
    if (/listed by(:|\s)+(the\s+)?(property\s+)?owner\b/i.test(text)) return 'OWNER';
    if (info && /\bowner\b/i.test(firstString(info.agentName, info.brokerName))) return 'OWNER';
    if (property && property.isListedByOwner === false && info && firstString(info.agentName, info.brokerName)) return 'AGENT';
    return '';
  }

  function readForSaleByOwner(property, text) {
    if (property) {
      if (property.isListedByOwner === true) return true;
      if (property.isListedByOwner === false) return false;
      var sub = property.listing_sub_type;
      if (isObject(sub)) {
        if (sub.is_FSBO === true || sub.is_forSaleByOwner === true) return true;
        if (sub.is_FSBA === true || sub.is_newHome === true) return false;
      }
      var info = isObject(property.attributionInfo) ? property.attributionInfo : null;
      if (info && /owner/i.test(firstString(info.agentName, info.brokerName))) return true;
      if (info && firstString(info.agentName)) return false;
    }
    if (/for sale by owner/i.test(text)) return true;
    return null;
  }

  /** The listing's own price history, newest or oldest first — whichever the page gave. */
  function readPriceHistory(property) {
    if (!property || !Array.isArray(property.priceHistory)) return [];
    var out = [];
    for (var i = 0; i < property.priceHistory.length && out.length < 40; i++) {
      var row = property.priceHistory[i];
      if (!isObject(row)) continue;
      var price = firstNumber(row.price, row.priceChange && row.price);
      if (price === null) continue;
      out.push({
        price: price,
        date: firstString(row.date, row.time),
        event: firstString(row.event, row.priceChangeRateLabel),
      });
    }
    return out;
  }

  /** An epoch in ms or seconds, or a date string → yyyy-mm-dd, or ''. */
  function isoDay(raw) {
    if (raw === undefined || raw === null || raw === '' || raw === 0) return '';
    var n = typeof raw === 'number' ? raw : (/^\d{9,}$/.test(String(raw)) ? Number(raw) : NaN);
    var date;
    if (isFinite(n)) date = new Date(n < 1e11 ? n * 1000 : n);
    else date = new Date(String(raw));
    if (isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
  }

  /**
   * HOA dues as a monthly figure, plus whether the page said there is an association at all
   * (D-156). Zillow states the fee as a number (`monthlyHoaFee`) or as prose in `resoFacts`
   * ("$1,200 annually", "$85 quarterly") — prose is converted by its own frequency, never assumed
   * to be monthly. "No HOA" is a real answer and comes back as `hasHoa: false`.
   */
  function readHoa(property, reso) {
    var monthly = firstNumber(property && property.monthlyHoaFee);
    if (monthly === null) {
      var prose = firstString(reso.hoaFee, reso.associationFee);
      var amount = firstNumber(prose);
      if (amount !== null) {
        var p = prose.toLowerCase();
        var divisor = /annual|year|\/\s*yr/.test(p) ? 12 : /semi|half/.test(p) ? 6 : /quarter/.test(p) ? 3 : 1;
        monthly = Math.round((amount / divisor) * 100) / 100;
      }
    }
    var hasHoa = null;
    if (monthly !== null && monthly > 0) hasHoa = true;
    else if (reso.hasAssociation === true) hasHoa = true;
    else if (reso.hasAssociation === false) hasHoa = false;
    return { hoaMonthly: monthly, hasHoa: hasHoa };
  }

  /**
   * Public-record facts the page states (D-156): the last sale, the tax assessment, and the
   * property-tax history. Zillow shows these on for-sale and off-market pages alike — they come
   * from the county, not the listing — so they are worth having on a lead nobody has listed.
   * Every value is optional; WDW range-checks all of them again.
   */
  function readPublicRecord(property, reso) {
    var out = {
      lastSoldPrice: null, lastSoldDate: '', taxAssessedValue: null, taxAssessedYear: null,
      annualTax: null, annualTaxYear: null, taxHistory: [],
    };
    if (!property) return out;

    out.lastSoldPrice = firstNumber(property.lastSoldPrice);
    out.lastSoldDate = isoDay(property.dateSold || property.lastSoldDate);
    // The price history names every sale, and is the only place the date of an older one lives.
    if (Array.isArray(property.priceHistory)) {
      for (var i = 0; i < property.priceHistory.length; i++) {
        var row = property.priceHistory[i];
        if (!isObject(row) || !/sold/i.test(firstString(row.event))) continue;
        var day = isoDay(row.date || row.time);
        if (!day || (out.lastSoldDate && day < out.lastSoldDate)) continue;
        if (!out.lastSoldDate || day > out.lastSoldDate || out.lastSoldPrice === null) {
          out.lastSoldDate = day;
          out.lastSoldPrice = firstNumber(row.price) !== null ? firstNumber(row.price) : out.lastSoldPrice;
        }
      }
    }

    if (Array.isArray(property.taxHistory)) {
      for (var t = 0; t < property.taxHistory.length && out.taxHistory.length < 15; t++) {
        var tax = property.taxHistory[t];
        if (!isObject(tax)) continue;
        var year = Number(isoDay(tax.time || tax.date).slice(0, 4)) || firstNumber(tax.year);
        if (!year) continue;
        out.taxHistory.push({
          year: year,
          taxPaid: firstNumber(tax.taxPaid),
          assessedValue: firstNumber(tax.value, tax.assessedValue),
        });
      }
    }
    var latestPaid = null;
    var latestAssessed = null;
    for (var h = 0; h < out.taxHistory.length; h++) {
      var e = out.taxHistory[h];
      if (e.taxPaid !== null && (!latestPaid || e.year > latestPaid.year)) latestPaid = e;
      if (e.assessedValue !== null && (!latestAssessed || e.year > latestAssessed.year)) latestAssessed = e;
    }

    out.taxAssessedValue = firstNumber(property.taxAssessedValue, reso.taxAssessedValue)
      || (latestAssessed ? latestAssessed.assessedValue : null);
    out.taxAssessedYear = firstNumber(property.taxAssessedYear, reso.taxAssessedYear)
      || (latestAssessed ? latestAssessed.year : null);
    out.annualTax = latestPaid ? latestPaid.taxPaid : firstNumber(reso.taxAnnualAmount);
    out.annualTaxYear = latestPaid ? latestPaid.year : null;
    return out;
  }

  function readParkingHeatingCooling(property) {
    var reso = property && isObject(property.resoFacts) ? property.resoFacts : {};
    var parking = firstString(reso.parkingFeatures && String(reso.parkingFeatures), reso.parking, reso.garageParkingCapacity && (reso.garageParkingCapacity + ' garage'));
    return {
      parking: parking,
      heating: firstString(reso.heating && String(reso.heating), reso.heatingSystem),
      cooling: firstString(reso.cooling && String(reso.cooling), reso.coolingSystem),
    };
  }

  // -------------------------------------------------------------------------
  // Results pages: many sales at once
  // -------------------------------------------------------------------------

  /**
   * Is this a list of properties rather than one property?
   *
   * A search or map page carries dozens of homes in its state, which is exactly what makes it
   * useful for comparables and exactly what makes it dangerous to read as a subject property.
   * The two readers are kept apart by this test so neither can be mistaken for the other.
   */
  function isResultsUrl(href) {
    var url;
    try { url = new URL(href); } catch { return false; }
    if (!/(^|\.)zillow\.com$/i.test(url.hostname)) return false;
    if (/\/homedetails\//i.test(url.pathname) || /_zpid/i.test(url.pathname)) return false;
    return true;
  }

  /** Every distinct property object on the page, richest copy of each kept. */
  function collectResultProperties(roots) {
    var byZpid = Object.create(null);
    var nodes = 0;
    var KEYS = [
      'streetAddress', 'address', 'city', 'state', 'zipcode', 'price', 'unformattedPrice',
      'beds', 'baths', 'area', 'livingArea', 'bedrooms', 'bathrooms', 'statusType',
      'homeStatus', 'dateSold', 'lastSoldPrice', 'latLong', 'latitude', 'detailUrl', 'hdpUrl',
    ];

    function score(obj) {
      var s = 0;
      for (var i = 0; i < KEYS.length; i++) {
        var v = obj[KEYS[i]];
        if (v !== undefined && v !== null && v !== '') s += 1;
      }
      return s;
    }

    function walk(node, depth) {
      if (nodes++ > MAX_NODES || depth > MAX_DEPTH || !isObject(node)) return;
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) walk(node[i], depth + 1);
        return;
      }
      if (node.zpid !== undefined && node.zpid !== null) {
        var key = String(node.zpid);
        var s = score(node);
        if (!byZpid[key] || s > byZpid[key].score) byZpid[key] = { score: s, obj: node };
      }
      for (var k in node) {
        if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
        // A results card nests `hdpData.homeInfo`, which carries the same zpid and MORE of the
        // fields scored above — so descending into it makes the inner copy beat the card and
        // silently loses the card's own detail URL and coordinates. The card is the candidate;
        // `resultToCandidate` reads homeInfo through it.
        if (k === 'hdpData') continue;
        var value = node[k];
        if (typeof value === 'string' && value.length > 40 && value.charAt(0) === '{') {
          var inner = safeJson(value);
          if (inner) { walk(inner, depth + 1); continue; }
        }
        walk(value, depth + 1);
      }
    }

    for (var r = 0; r < roots.length; r++) walk(roots[r], 0);
    var out = [];
    for (var zpid in byZpid) if (byZpid[zpid].score > 0) out.push(byZpid[zpid].obj);
    return out;
  }

  /** Absolute listing URL for a result row, from whichever field the page used. */
  function resultUrl(row, origin) {
    var raw = firstString(row.detailUrl, row.hdpUrl, row.url);
    if (!raw) return '';
    if (/^https?:/i.test(raw)) return raw;
    return origin.replace(/\/$/, '') + '/' + raw.replace(/^\//, '');
  }

  /** "Sep 2, 2026" / an epoch in ms / "2026-09-02" → yyyy-mm-dd, or ''. */
  function soldDate(row) {
    var raw = row.dateSold !== undefined && row.dateSold !== null ? row.dateSold : row.soldDate;
    var info = isObject(row.hdpData) && isObject(row.hdpData.homeInfo) ? row.hdpData.homeInfo : null;
    if ((raw === undefined || raw === null || raw === 0) && info) raw = info.dateSold;
    if (raw === undefined || raw === null || raw === '' || raw === 0) return '';
    var date = typeof raw === 'number' || /^\d{10,}$/.test(String(raw))
      ? new Date(Number(raw))
      : new Date(String(raw));
    if (isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
  }

  /**
   * One row of a results page, flattened.
   *
   * A card and its `hdpData.homeInfo` carry the same facts under different names, and which
   * one is populated varies by page and by build — so every field is looked for in both, and
   * a row that yields no address or no price is returned anyway with those blank. Deciding
   * what is usable is WDW's job (`domain/compCapture`), not this reader's.
   */
  function resultToCandidate(row, origin) {
    var info = isObject(row.hdpData) && isObject(row.hdpData.homeInfo) ? row.hdpData.homeInfo : {};
    var address = isObject(row.address) ? row.address : {};
    var latLong = isObject(row.latLong) ? row.latLong : {};
    var full = typeof row.address === 'string' ? row.address : '';
    // "3421 Beech Grove Rd, Memphis, TN 38118" → parts, when only the joined form is given.
    var parts = full ? full.split(',').map(function (x) { return x.trim(); }) : [];
    var tail = parts.length >= 3 ? parts[parts.length - 1].split(/\s+/) : [];

    var price = firstNumber(
      info.price, row.unformattedPrice, row.price, info.lastSoldPrice, row.lastSoldPrice,
    );

    return {
      sourceId: firstString(row.zpid, info.zpid),
      url: resultUrl(row, origin),
      address: {
        street: firstString(address.streetAddress, info.streetAddress, row.streetAddress, parts[0]),
        city: firstString(address.city, info.city, row.city, parts.length >= 3 ? parts[1] : ''),
        state: firstString(address.state, info.state, row.state, tail[0]),
        zip: firstString(address.zipcode, info.zipcode, row.zipcode, tail[1]),
      },
      salePrice: price,
      saleDate: soldDate(row),
      sqft: firstNumber(info.livingArea, row.area, row.livingArea, info.lotAreaValue && null),
      beds: firstNumber(info.bedrooms, row.beds, row.bedrooms),
      baths: firstNumber(info.bathrooms, row.baths, row.bathrooms),
      latitude: firstNumber(latLong.latitude, info.latitude, row.latitude),
      longitude: firstNumber(latLong.longitude, info.longitude, row.longitude),
      status: firstString(row.statusType, info.homeStatus, row.homeStatus),
    };
  }

  /**
   * The map rectangle the operator is CURRENTLY looking at, from the URL.
   *
   * This matters for the same reason D-112 did, and it is the same bug wearing different
   * clothes: Zillow is a single-page app, so panning and zooming the map fetches new results
   * and re-renders the list, while `__NEXT_DATA__` still holds the search the page was LOADED
   * with. Reading the page state alone therefore reports whatever area you started in — the
   * owner zoomed into one Frayser neighbourhood and was offered sales two and three miles away
   * (reported 2026-09-12).
   *
   * The URL is the one thing that keeps up: Zillow rewrites `searchQueryState` into it as the
   * map moves. So the bounds come from there, never from the page state, which would be as
   * stale as the results themselves.
   */
  function currentMapBounds(href) {
    var raw = '';
    try { raw = new URL(href).searchParams.get('searchQueryState') || ''; } catch { return null; }
    if (!raw) return null;
    var state = safeJson(raw);
    if (!state || !isObject(state.mapBounds)) return null;
    var b = state.mapBounds;
    var north = firstNumber(b.north);
    var south = firstNumber(b.south);
    var east = firstNumber(b.east);
    var west = firstNumber(b.west);
    if (north === null || south === null || east === null || west === null) return null;
    return { north: north, south: south, east: east, west: west };
  }

  function withinBounds(candidate, bounds) {
    if (!bounds) return true;
    if (candidate.latitude === null || candidate.longitude === null) return true; // cannot judge
    return candidate.latitude <= bounds.north && candidate.latitude >= bounds.south
      && candidate.longitude <= bounds.east && candidate.longitude >= bounds.west;
  }

  /**
   * The listings the page is showing RIGHT NOW, by zpid, read off the rendered list.
   *
   * The DOM is the only part of a single-page app that keeps up. `__NEXT_DATA__` is written
   * once, at load, so after a pan or a zoom it describes an area the operator has left —
   * missing every home they can now see. Comparing the two is what tells us the difference,
   * and the difference is what the popup uses to decide whether to refresh the page itself.
   */
  function renderedZpids(doc) {
    var found = Object.create(null);
    var links = doc.querySelectorAll('a[href*="_zpid"]');
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href') || '';
      var m = href.match(/\/(\d+)_zpid/);
      if (m) found[m[1]] = true;
    }
    return found;
  }

  /** Read a results page into a list of candidate comparables. */
  function extractZillowResults(doc, win) {
    var href = (win && win.location && win.location.href) || (doc && doc.URL) || '';
    var origin = '';
    try { origin = new URL(href).origin; } catch { origin = 'https://www.zillow.com'; }
    var bounds = currentMapBounds(href);
    var rendered = renderedZpids(doc);
    var renderedCount = Object.keys(rendered).length;
    var rows = collectResultProperties(collectJsonRoots(doc));
    var candidates = [];
    var known = Object.create(null);
    var outsideView = 0;
    for (var i = 0; i < rows.length; i++) {
      var candidate = resultToCandidate(rows[i], origin);
      if (!candidate.address.street && !candidate.url) continue;
      // Marked rather than dropped: the operator may have panned since the page loaded, and a
      // sale just off the edge of the map can still be the right comparable. The popup hides
      // them by default and says how many it is holding back.
      candidate.inView = withinBounds(candidate, bounds);
      // Whether the page is actually showing this one. `null` when the list could not be read
      // at all, which means "no opinion" rather than "not on the page".
      candidate.onPage = renderedCount === 0 ? null : !!rendered[candidate.sourceId];
      if (!candidate.inView) outsideView++;
      if (candidate.sourceId) known[candidate.sourceId] = true;
      candidates.push(candidate);
    }

    // Homes the page is showing that its loaded data knows nothing about. Any at all means the
    // operator has moved the map since the page loaded, and the facts for what they are now
    // looking at do not exist in this document yet — a reload is the only way to get them.
    var missingFromState = 0;
    for (var zpid in rendered) if (!known[zpid]) missingFromState++;

    return {
      kind: 'RESULTS',
      payloadVersion: PAYLOAD_VERSION,
      source: 'zillow',
      capturedAt: new Date().toISOString(),
      url: href,
      /** Null when the URL carried no map state — then every candidate reads as in view. */
      mapBounds: bounds,
      outsideView: outsideView,
      renderedCount: renderedCount,
      missingFromState: missingFromState,
      candidates: candidates,
    };
  }

  /**
   * Build the capture. `doc` and `win` are arguments rather than globals so a test can hand
   * this a fixture document.
   */
  function extractZillowProperty(doc, win) {
    var href = (win && win.location && win.location.href) || (doc && doc.URL) || '';
    var url = fromUrl(href);
    var roots = collectJsonRoots(doc);
    var found = findPropertyObject(roots, url.zpid, url.slug);
    var property = found.property;
    var ld = fromJsonLd(collectJsonLd(doc));
    var text = pageText(doc);
    var title = addressFromTitle(doc);

    var address = property && isObject(property.address) ? property.address : {};
    var street = firstString(
      property && property.streetAddress, address.streetAddress, ld.street, title && title.street,
    );
    var city = firstString(property && property.city, address.city, ld.city, title && title.city);
    var state = firstString(property && property.state, address.state, ld.state, title && title.state, url.state);
    var zip = firstString(
      property && property.zipcode, address.zipcode, ld.zip, title && title.zip, url.zip,
    );

    var price = firstNumber(
      property && property.price,
      property && property.unformattedPrice,
      property && property.listPrice,
      property && property.priceForHDP,
      ld.price,
      priceFromText(text),
    );

    var reso = property && isObject(property.resoFacts) ? property.resoFacts : {};
    var hvac = readParkingHeatingCooling(property);
    var hoa = readHoa(property, reso);

    return {
      kind: 'DETAIL',
      payloadVersion: PAYLOAD_VERSION,
      source: 'zillow',
      capturedAt: new Date().toISOString(),
      url: href,
      sourceId: firstString(property && property.zpid, url.zpid),
      address: {
        street: street,
        unit: firstString(property && property.unit, address.unit, reso.unitNumber),
        city: city,
        state: state,
        zip: zip,
      },
      listing: {
        price: price,
        status: firstString(
          property && property.homeStatus, property && property.listingStatus,
          property && property.statusType, reso.standardStatus,
        ),
        daysOnMarket: daysOnMarket(property),
        propertyType: firstString(property && property.homeType, property && property.propertyTypeDimension, reso.homeType),
        forSaleByOwner: readForSaleByOwner(property, text),
        forRent: property ? /RENT/i.test(firstString(property.homeStatus)) : null,
        description: firstString(property && property.description, ld.description),
      },
      facts: {
        beds: firstNumber(property && property.bedrooms, property && property.beds, reso.bedrooms, ld.beds),
        baths: firstNumber(
          property && property.bathrooms, property && property.baths,
          reso.bathroomsFloat, reso.bathroomsTotalInteger, ld.baths,
        ),
        sqft: firstNumber(
          property && property.livingArea, property && property.livingAreaValue,
          property && property.area, reso.livingArea, ld.sqft,
        ),
        yearBuilt: firstNumber(property && property.yearBuilt, reso.yearBuilt, ld.yearBuilt),
        lotSizeSqft: lotSizeSqft(property),
        county: firstString(property && property.county, reso.county),
        zestimate: firstNumber(property && property.zestimate),
        rentZestimate: firstNumber(property && property.rentZestimate),
        hoaMonthly: hoa.hoaMonthly,
        hasHoa: hoa.hasHoa,
        latitude: firstNumber(property && property.latitude, ld.latitude),
        longitude: firstNumber(property && property.longitude, ld.longitude),
        parking: hvac.parking,
        heating: hvac.heating,
        cooling: hvac.cooling,
      },
      agent: readAgent(property, text),
      priceHistory: readPriceHistory(property),
      publicRecord: readPublicRecord(property, reso),
      pageText: text,
      /** What the reader managed to use, for the popup's own diagnostics. */
      readFrom: {
        pageState: !!property,
        jsonLd: !!(ld.street || ld.price),
        title: !!title,
        url: !!url.zpid,
        /**
         * The page's data described some OTHER property and was refused. On Zillow this
         * means the tab navigated without reloading, and the fix is to reload it — which
         * the popup does by itself.
         */
        staleState: !property && found.rejected > 0,
        rejectedCandidates: found.rejected,
      },
    };
  }

  /** Whichever reader the page calls for. One injection, one answer, no guessing upstream. */
  function extractZillowPage(doc, win) {
    var href = (win && win.location && win.location.href) || (doc && doc.URL) || '';
    return isResultsUrl(href) ? extractZillowResults(doc, win) : extractZillowProperty(doc, win);
  }

  // Parked for the unit tests; harmless on a live page.
  globalThis.__wdwZillowExtract = extractZillowProperty;
  globalThis.__wdwZillowExtractResults = extractZillowResults;
  globalThis.__wdwZillowExtractPage = extractZillowPage;

  // The value of this expression is what `chrome.scripting.executeScript` returns.
  return extractZillowPage(document, window);
})();
