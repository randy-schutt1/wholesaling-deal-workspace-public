/**
 * The extension's only moving part — the same shape as the Zillow extension's worker (D-111).
 *
 * On an explicit click, and only then:
 *
 *   1. Reads the LeadZolo tab in front, by injecting `inject/leadzolo-extract.js`. Permission
 *      comes from `activeTab` — that one tab, at that moment. There is no LeadZolo host
 *      permission and no content script sitting on every page.
 *   2. Hands the lead to WDW by calling `window.__wdwCapture.ingestLead` in a WDW tab. WDW
 *      validates, withholds DNC numbers, deduplicates and stores it; this extension holds no
 *      database logic and no credentials.
 *   3. Opens the resulting property.
 *
 * It never crawls, never follows a link, never clicks anything on LeadZolo, and never retries
 * on its own.
 */

import { getSettings, originPattern } from './lib/settings.js';

const BRIDGE_WAIT_MS = 20000;
const TAB_LOAD_MS = 20000;
const REACHABLE_MS = 4000;

/**
 * Runs INSIDE the WDW page, in its own JavaScript world. Serialized and injected, so it can use
 * only its arguments; it waits for the app to install its bridge, then makes one call.
 */
async function callWdwBridge(kind, payload, timeoutMs) {
  const startedAt = Date.now();
  while (!window.__wdwCapture) {
    if (Date.now() - startedAt > timeoutMs) {
      return { status: 'error', code: 'NO_BRIDGE', hasRoot: !!document.getElementById('root') };
    }
    await new Promise((resolve) => { setTimeout(resolve, 150); });
  }
  try {
    if (kind === 'ping') return await window.__wdwCapture.ping();
    if (!window.__wdwCapture.ingestLead) return { status: 'error', code: 'OLD_BRIDGE' };
    return await window.__wdwCapture.ingestLead(payload);
  } catch (error) {
    return { status: 'error', code: 'BRIDGE_THREW', message: String(error && error.message ? error.message : error) };
  }
}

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
        resolve(false); return;
      }
      if (Date.now() - startedAt > TAB_LOAD_MS) { resolve(false); return; }
      setTimeout(poll, 200);
    };
    poll();
  });
}

/** A WDW tab already open on that origin (fastest — the database is open), or a new background one. */
async function resolveWdwTab(baseUrl) {
  const pattern = originPattern(baseUrl);
  if (!pattern) throw new Error('The WDW address in settings is not a valid URL.');
  const allowed = await chrome.permissions.contains({ origins: [pattern] });
  if (!allowed) {
    throw new Error(`This extension has not been allowed to talk to ${baseUrl}. Open its Options and save the address again to grant it.`);
  }
  const existing = await chrome.tabs.query({ url: pattern });
  const usable = existing.find((t) => typeof t.id === 'number');
  if (usable) return { tabId: usable.id };
  if (!(await isReachable(baseUrl))) {
    throw new Error(`WDW appears to be offline at ${baseUrl}. Start WDW and try again.`);
  }
  const created = await chrome.tabs.create({ url: baseUrl, active: false });
  await waitForTabLoad(created.id);
  return { tabId: created.id };
}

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
      ? 'That WDW tab is running a build without the capture bridge. Reload the WDW tab.'
      : `No WDW app answered at ${baseUrl}. Check the address in Options.`);
  }
  if (result.code === 'OLD_BRIDGE') {
    throw new Error('That WDW tab predates LeadZolo capture. Reload the WDW tab (or rebuild/redeploy WDW) and try again.');
  }
  if (result.code === 'BRIDGE_THREW') {
    throw new Error('WDW could not save that lead. Reload the WDW tab and try again.');
  }
  return { result, tabId: tab.tabId, baseUrl };
}

/** Read the lead page in the given tab. */
async function previewTab(tabId) {
  let injected;
  try {
    [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/inject/leadzolo-extract.js'],
    });
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    if (/cannot access|activeTab|extension manifest/i.test(message)) {
      throw new Error('Chrome would not let the extension read that tab. Click the extension icon again with the lead page in front.');
    }
    throw new Error(message);
  }
  const capture = injected && injected.result;
  if (!capture || !capture.url) throw new Error('Nothing could be read from that page. Reload it and try again.');
  capture.extensionVersion = chrome.runtime.getManifest().version;
  return capture;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handle = async () => {
    if (message.type === 'PREVIEW') return { ok: true, capture: await previewTab(message.tabId) };
    if (message.type === 'INGEST') {
      const { result, tabId } = await callWdw('ingestLead', message.payload);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result, wdwTabId: tabId };
    }
    if (message.type === 'PING') {
      const { result, baseUrl } = await callWdw('ping', null);
      if (result.status === 'error') return { ok: false, message: result.message };
      return { ok: true, result, baseUrl };
    }
    if (message.type === 'OPEN') {
      const { baseUrl } = await getSettings();
      const target = `${baseUrl}/${String(message.path ?? '').replace(/^\/+/, '')}`;
      if (typeof message.wdwTabId === 'number') {
        try {
          const tab = await chrome.tabs.update(message.wdwTabId, { url: target, active: true });
          if (tab && typeof tab.windowId === 'number') await chrome.windows.update(tab.windowId, { focused: true });
          return { ok: true };
        } catch { /* the tab was closed meanwhile */ }
      }
      await chrome.tabs.create({ url: target, active: true });
      return { ok: true };
    }
    throw new Error(
      `This extension's background worker is running an older version of itself and does not know "${message.type}". `
      + 'Turn the extension off and on at chrome://extensions, then try again.',
    );
  };
  handle().then(sendResponse, (error) => {
    sendResponse({ ok: false, message: String(error && error.message ? error.message : error) });
  });
  return true;
});
