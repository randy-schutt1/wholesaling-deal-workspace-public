/**
 * One setting: which workspace a capture is filed into.
 *
 * Two presets, because there are two real answers and the difference is invisible from a
 * popup — browser storage is per origin, so the deployed site and the local server are two
 * databases that are one workspace only while both are signed in to the same cloud account.
 * Choosing one also ASKS Chrome for permission to talk to it, in Chrome's own dialog.
 */

import {
  WORKSPACES, getSettings, normalizeBaseUrl, originPattern, setSettings,
} from './lib/settings.js';

const base = document.getElementById('base');
const result = document.getElementById('result');
const choices = document.getElementById('choices');

function say(kind, message) {
  result.replaceChildren();
  const node = document.createElement('div');
  node.className = `banner ${kind}`;
  node.textContent = message;
  result.appendChild(node);
}

function renderChoices(active) {
  choices.replaceChildren();
  for (const workspace of WORKSPACES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'choice';
    const selected = normalizeBaseUrl(active) === normalizeBaseUrl(workspace.url);
    button.setAttribute('aria-pressed', String(selected));

    const tick = document.createElement('span');
    tick.className = 'tick';
    tick.textContent = selected ? '✓ in use' : '';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = workspace.label;
    const url = document.createElement('div');
    url.className = 'url';
    url.textContent = workspace.url;
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = workspace.hint;

    button.append(tick, name, url, hint);
    button.addEventListener('click', () => { base.value = workspace.url; void save(); });
    choices.appendChild(button);
  }
}

async function save() {
  const origin = normalizeBaseUrl(base.value);
  if (!origin) {
    say('bad', 'That is not a usable address. Use something like http://localhost:4173');
    return;
  }
  const pattern = originPattern(origin);
  let allowed = await chrome.permissions.contains({ origins: [pattern] });
  if (!allowed) {
    // Must be requested from this click; Chrome refuses the dialog otherwise.
    allowed = await chrome.permissions.request({ origins: [pattern] });
  }
  await setSettings({ baseUrl: origin });
  base.value = origin;
  renderChoices(origin);
  if (!allowed) {
    say('warn', `Saved, but Chrome was not allowed to talk to ${origin}. Captures will fail until you allow it.`);
    return;
  }
  say('ok', `Captures now go to ${origin}`);
  void test();
}

/** Ask the workspace who it is — and whether it is syncing, which is the part that matters. */
async function test() {
  const response = await chrome.runtime.sendMessage({ type: 'PING' });
  if (!response || !response.ok) {
    say('bad', (response && response.message) || 'No answer from WDW.');
    return;
  }
  const info = response.result;
  const sync = info.sync ?? {};
  const line = `Connected to "${info.workspaceName}"`
    + `${info.operator ? ` as ${info.operator}` : ''} (schema v${info.schemaVersion}).`;
  if (!sync.configured) {
    say('warn', `${line} This copy has no cloud sync configured, so captures stay in this browser only.`);
    return;
  }
  if (!sync.signedIn) {
    say('warn', `${line} NOT signed in to cloud sync — captures are saved here and will upload`
      + ' whenever you sign in, but they will not appear in your other workspace until you do.');
    return;
  }
  say('ok', `${line} Cloud sync on as ${sync.email}`
    + `${sync.pending ? `, ${sync.pending} change${sync.pending === 1 ? '' : 's'} waiting to upload` : ''}.`);
}

getSettings().then((settings) => {
  base.value = settings.baseUrl;
  renderChoices(settings.baseUrl);
});

document.getElementById('save').addEventListener('click', () => { void save(); });
document.getElementById('test').addEventListener('click', () => {
  say('warn', 'Checking…');
  void test();
});
