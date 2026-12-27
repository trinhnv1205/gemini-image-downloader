// Background service worker.
// - Downloads images with chrome.downloads (at most 3 files at a time).
// - Fetches thumbnails (using the extension's host permissions) and returns data URLs to the Side Panel.
// Only accepts messages from this extension and only fetches Gemini image URLs.

// Chrome service worker: load utils here. Firefox event page: utils.js is
// already loaded via background.scripts in the Firefox manifest, and
// importScripts does not exist in a page context.
if (typeof importScripts === 'function') importScripts('utils.js');

// Clicking the extension icon opens the Side Panel (Chrome only; Firefox
// opens the sidebar from the sidebar_action button instead).
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('setPanelBehavior failed', err));
}

const MAX_CONCURRENT = 3;
// Keep below the ~30s idle lifetime of the Chrome service worker / Firefox
// event page: past this we count the item as started instead of risking the
// page unloading mid-batch and the panel hanging forever.
const ITEM_TIMEOUT_MS = 25000;

function isTrustedSender(sender) {
  return Boolean(sender) && sender.id === chrome.runtime.id;
}

// Start downloading one item. Resolves true once started and still running or complete; false on error.
function downloadOne(item) {
  return new Promise((resolve) => {
    if (!GIDUtils.isDownloadableUrl(item.url)) {
      resolve(false);
      return;
    }
    chrome.downloads.download(
      {
        url: item.url,
        filename: GIDUtils.sanitizeFilename(item.filename),
        saveAs: false,
        conflictAction: 'uniquify'
      },
      (downloadId) => {
        if (chrome.runtime.lastError || downloadId === undefined) {
          resolve(false);
          return;
        }
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          chrome.downloads.onChanged.removeListener(listener);
          clearTimeout(timer);
          resolve(ok);
        };
        const listener = (delta) => {
          if (delta.id !== downloadId || !delta.state) return;
          if (delta.state.current === 'complete') finish(true);
          else if (delta.state.current === 'interrupted') finish(false);
        };
        // Past the timeout but still running in the browser: count it as started, not as a failure.
        const timer = setTimeout(() => finish(true), ITEM_TIMEOUT_MS);
        chrome.downloads.onChanged.addListener(listener);
        // A small image can finish before the listener is there; without this it waited for the timeout.
        chrome.downloads.search({ id: downloadId }, (found) => {
          const state = found && found[0] && found[0].state;
          if (state === 'complete') finish(true);
          else if (state === 'interrupted') finish(false);
        });
      }
    );
  });
}

async function downloadAll(items) {
  const list = items.slice(0, GIDUtils.MAX_BATCH);
  let started = 0;
  let failed = 0;
  let next = 0;

  async function worker() {
    while (next < list.length) {
      const item = list[next++];
      if (await downloadOne(item)) started++;
      else failed++;
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(MAX_CONCURRENT, list.length); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  // Items over the batch limit count as failed
  failed += items.length - list.length;
  return { ok: true, started, failed };
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// Fetch a thumbnail with the extension's host permissions (not blocked by CORS like a web page would be).
async function fetchThumb(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = res.headers.get('content-type') || 'image/jpeg';
  const bytes = new Uint8Array(await res.arrayBuffer());
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isTrustedSender(sender) || !message) return false;

  if (message.type === 'DOWNLOAD' && Array.isArray(message.items)) {
    downloadAll(message.items)
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, started: 0, failed: message.items.length, error: String(err) }));
    return true;
  }

  if (message.type === 'THUMB') {
    if (!GIDUtils.isAllowedImageUrl(message.url)) {
      sendResponse({ ok: false, error: 'Invalid URL' });
      return false;
    }
    fetchThumb(message.url)
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});
