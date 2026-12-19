import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import { requestPersistentStorage } from './storage/persistence';
import { startSnapshotWatcher } from './storage/snapshot';
import { startCloudSnapshotWatcher } from './storage/cloudSnapshot';
import { startCloudRecordSync } from './storage/cloudSync';
import { installExtensionCaptureBridge } from './capture/extensionBridge';

// Ask once per load for durable storage, so the browser stops treating this workspace's
// IndexedDB as evictable cache. Fire-and-forget: it never blocks first paint and never
// throws, and the app is unchanged if the browser declines.
void requestPersistentStorage();

// Write a snapshot to the operator's chosen folder a few seconds after any change. Does
// nothing until a folder has been chosen, and nothing on a browser without the API.
startSnapshotWatcher();

// And a copy off this machine every few minutes, if a Supabase project is configured and
// signed in. Does nothing otherwise, and can never block or fail a local save.
startCloudSnapshotWatcher();

// Mirror individual saved records to Supabase and listen for changes made in another browser.
// IndexedDB remains the offline working copy; the durable outbox retries interrupted uploads.
startCloudRecordSync();

// Let the browser extension hand this tab a captured listing. Installed before render and
// outside React, so a capture still works while a first-run or recovery screen is showing.
installExtensionCaptureBridge();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
