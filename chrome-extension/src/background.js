/**
 * The extension's only moving part.
 *
 * It does three things, all of them on an explicit click:
 *
 *   1. Reads the Zillow tab the operator is looking at, by injecting `inject/zillow-extract.js`
 *      into it. Permission to do that comes from `activeTab` — granted for that one tab, at the
 *      moment the extension is clicked, and for nothing else. There is no Zillow host
 *      permission and no content script standing by on every page.
 *   2. Hands the capture to WDW, by calling `window.__wdwCapture.ingest` in a WDW tab. WDW
 *      validates, deduplicates and stores it; this extension holds no database logic and no
 *      credentials.
 *   3. Opens the resulting property.
 *
 * It never crawls, never follows a link, never opens a page the operator did not ask for, and
 * never retries on its own.
 */

import {
  DEFAULT_BASE_URL, LEGACY_DEFAULT_BASE_URL, getSettings, originPattern,
} from './lib/settings.js';

/**
 * The default target moved from the local workspace to the deployed one (owner, 2026-09-12).
 *
 * Only a stored value that is still the OLD DEFAULT is moved — that was our choice, not the
 * operator's. An address they typed themselves is left alone, and the marker means this never
 * runs twice, so choosing the local workspace back sticks.
 */
chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get({ baseUrl: '', defaultMigration: '' });
  if (stored.defaultMigration === 'deployed-v1') return;
  const patch = { defaultMigration: 'deployed-v1' };
  if (!stored.baseUrl || stored.baseUrl === LEGACY_DEFAULT_BASE_URL) patch.baseUrl = DEFAULT_BASE_URL;
  await chrome.storage.local.set(patch);
});

/** Seconds the WDW page gets to finish booting before we give up on its bridge. */
const BRIDGE_WAIT_MS = 20000;
/** Seconds a freshly opened WDW tab gets to finish loading. */
const TAB_LOAD_MS = 20000;
/** Seconds to wait for WDW's server to answer before calling it offline. */
const REACHABLE_MS = 4000;

/**
 * Runs INSIDE the WDW page, in the page's own JavaScript world.
 *
 * Serialized and injected, so it can use only its arguments. It waits for the app to install
 * its bridge — a freshly opened tab is still booting React when this arrives — and then makes
 * one call. Anything it returns must be structured-cloneable, so it is plain objects only.
 */
async function callWdwBridge(kind, payload, timeoutMs) {
  const startedAt = Date.now();
  while (!window.__wdwCapture) {
    if (Date.now() - startedAt > timeoutMs) {
      return {
        status: 'error',
        code: 'NO_BRIDGE',
        href: location.href,
        title: document.title,
        hasRoot: !!document.getElementById('root'),
      };
    }
    await new Promise((resolve) => { setTimeout(resolve, 150); });
  }
  try {
    if (kind === 'ping') return await window.__wdwCapture.ping();
    if (kind === 'subjects') {
      if (!window.__wdwCapture.subjects) {
        return { status: 'error', code: 'OLD_BRIDGE' };
      }
      return await window.__wdwCapture.subjects();
    }
    if (kind === 'ingestComps') {
      if (!window.__wdwCapture.ingestComps) {
        return { status: 'error', code: 'OLD_BRIDGE' };
      }
      return await window.__wdwCapture.ingestComps(payload);
    }
    if (kind === 'lookup' || kind === 'search') {
      if (!window.__wdwCapture[kind]) {
        return { status: 'error', code: 'OLD_BRIDGE' };
      }
      return await window.__wdwCapture[kind](payload);
    }
    if (kind === 'addPpl') {
      if (!window.__wdwCapture.addPpl) {
        return { status: 'error', code: 'OLD_BRIDGE' };
      }
      return await window.__wdwCapture.addPpl(payload);
    }
    return await window.__wdwCapture.ingest(payload);
  } catch (error) {
    return { status: 'error', code: 'BRIDGE_THREW', message: String(error && error.message ? error.message : error) };
  }
}

/** Is WDW's server answering at all? Asked before opening a tab, so "offline" is definite. */
async function isReachable(baseUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REACHABLE_MS);
  try {
    await fetch(`${baseUrl}/`, { method: 'GET', cache: 'no-store', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function waitForTabLoad(tabId) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const poll = async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === 'complete') { resolve(true); return; }
      } catch {
        resolve(false); return; // the tab went away
      }
      if (Date.now() - startedAt > TAB_LOAD_MS) { resolve(false); return; }
      setTimeout(poll, 200);
    };
    poll();
  });
}

/**
 * The WDW tab to talk to: one the operator already has open on that origin, or a new
 * background tab.
 *
 * Preferring an existing tab is not just politeness — that tab already has the database open
 * and the app booted, which makes a capture land in well under a second.
 */
async function resolveWdwTab(baseUrl) {
  const pattern = originPattern(baseUrl);
  if (!pattern) throw new Error('The WDW address in settings is not a valid URL.');

  const allowed = await chrome.permissions.contains({ origins: [pattern] });
  if (!allowed) {
    throw new Error(`This extension has not been allowed to talk to ${baseUrl}. Open its Options and save the address again to grant it.`);
  }

  const existing = await chrome.tabs.query({ url: pattern });
  const usable = existing.find((t) => typeof t.id === 'number');
  if (usable) return { tabId: usable.id, windowId: usable.windowId, opened: false };

  if (!(await isReachable(baseUrl))) {
    throw new Error(`WDW appears to be offline at ${baseUrl}. Start the local WDW server and try again.`);
  }
  const created = await chrome.tabs.create({ url: baseUrl, active: false });
  await waitForTabLoad(created.id);
  return { tabId: created.id, windowId: created.windowId, opened: true };
}

/** One call into a WDW tab, with every failure turned into a sentence. */
async function callWdw(kind, payload) {
  const { baseUrl } = await getSettings();
  const tab = await resolveWdwTab(baseUrl);
  let result;
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.tabId },
      world: 'MAIN',
      func: callWdwBridge,
      args: [kind, payload ?? null, BRIDGE_WAIT_MS],
    });
    result = injected && injected.result;
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    if (/cannot access|chrome-error|extension manifest/i.test(message)) {
      throw new Error(`Could not reach WDW at ${baseUrl}. Check that it is running and that the address in Options matches.`);
    }
    throw new Error(message);
  }

  if (!result) throw new Error('WDW returned nothing. Reload the WDW tab and try again.');
  if (result.code === 'NO_BRIDGE') {
    throw new Error(result.hasRoot
      ? 'That WDW tab is running a build without the capture bridge. Rebuild WDW (npm run build) and reload the tab.'
      : `No WDW app answered at ${baseUrl}. Check the address in Options.`);
  }
  if (result.code === 'OLD_BRIDGE') {
    throw new Error('That WDW tab is running an older build that does not support this request. Update WDW and reload the tab.');
  }
  if (result.code === 'BRIDGE_THREW') {
    throw new Error('WDW could not save that capture. Reload the WDW tab and try again.');
  }
  return { result, tabId: tab.tabId, windowId: tab.windowId, baseUrl };
}

/**
 * Reload the listing tab, then read it.
 *
 * Zillow is a single-page app: navigating between listings swaps the URL and the visible page
 * but leaves the previous property in `__NEXT_DATA__`. The reader refuses stale data rather
 * than reporting the wrong house (D-112), and a reload is what makes the page state describe
 * the page again. Doing it here means the operator never has to know that.
 *
 * `activeTab` survives a same-origin reload, so no further permission is needed.
 */
async function reloadAndPreviewTab(tabId) {
  await chrome.tabs.reload(tabId);
  // A tab still reports `complete` for a moment after reload() is called.
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  await waitForTabLoad(tabId);
  return previewTab(tabId);
}

/** Read the listing page in the given tab. */
async function previewTab(tabId) {
  let injected;
  try {
    [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      files: ['src/inject/zillow-extract.js'],
    });
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    if (/cannot access|activeTab|extension manifest/i.test(message)) {
      throw new Error('Chrome would not let the extension read that tab. Click the extension icon again with the listing page in front.');
    }
    throw new Error(message);
  }
  const capture = injected && injected.result;
  if (!capture || !capture.url) {
    throw new Error('Nothing could be read from that page. Reload the listing and try again.');
  }
  capture.extensionVersion = chrome.runtime.getManifest().version;
  return capture;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handle = async () => {
    if (message.type === 'PREVIEW') {
      return { ok: true, capture: await previewTab(message.tabId) };
    }
    if (message.type === 'RELOAD_PREVIEW') {
      return { ok: true, capture: await reloadAndPreviewTab(message.tabId) };
    }
    if (message.type === 'INGEST') {
      const { result, tabId, baseUrl } = await callWdw('ingest', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result, wdwTabId: tabId, baseUrl };
    }
    // D-156: what saving would attach to, asked before anything is saved; and the operator's
    // own search for the record. An older WDW build answers OLD_BRIDGE, which the popup treats
    // as "could not check" and falls back to the plain save.
    if (message.type === 'LOOKUP') {
      const { result } = await callWdw('lookup', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result };
    }
    if (message.type === 'SEARCH') {
      const { result } = await callWdw('search', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, candidates: result.candidates };
    }
    if (message.type === 'ADD_PPL') {
      const { result } = await callWdw('addPpl', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result };
    }
    if (message.type === 'SUBJECTS') {
      const { result } = await callWdw('subjects', null);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, subjects: result.subjects };
    }
    if (message.type === 'INGEST_COMPS') {
      const { result, tabId, baseUrl } = await callWdw('ingestComps', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result, wdwTabId: tabId, baseUrl };
    }
    if (message.type === 'PING') {
      const { result, baseUrl } = await callWdw('ping', null);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result, baseUrl };
    }
    if (message.type === 'OPEN') {
      const { baseUrl } = await getSettings();
      const target = `${baseUrl}/${String(message.path ?? '').replace(/^\/+/, '')}`;
      const tabId = message.wdwTabId;
      if (typeof tabId === 'number') {
        try {
          const tab = await chrome.tabs.update(tabId, { url: target, active: true });
          if (tab && typeof tab.windowId === 'number') {
            await chrome.windows.update(tab.windowId, { focused: true });
          }
          return { ok: true };
        } catch { /* the tab was closed meanwhile — fall through to a new one */ }
      }
      await chrome.tabs.create({ url: target, active: true });
      return { ok: true };
    }
    // Our own popup is the only caller, so an unrecognised request means exactly one thing:
    // this service worker is an OLDER copy of itself than the popup that called it. Chrome
    // keeps a running worker alive across a reload of an unpacked extension, so the popup
    // updates and the worker does not. Say that, rather than naming a message nobody can act
    // on. (Owner hit this as "Unknown request: SUBJECTS", 2026-09-12.)
    throw new Error(
      `This extension's background worker is running an older version of itself and does not `
      + `know "${message.type}". Turn the extension off and on at chrome://extensions — the `
      + 'reload arrow often leaves the old worker running — then try again.',
    );
  };

  handle().then(sendResponse, (error) => {
    sendResponse({ ok: false, message: String(error && error.message ? error.message : error) });
  });
  return true; // the response is async
});
