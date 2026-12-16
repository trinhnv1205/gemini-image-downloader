// Side Panel: lists the images on the open Gemini tab (chat or Library),
// lets you select them, and downloads the selection.
(function () {
  'use strict';

  const GEMINI_HOME = 'https://gemini.google.com/app';
  const GEMINI_PREFIX = 'https://gemini.google.com/';
  const THUMB_CONCURRENCY = 4;
  const HOLD_MS = 500;

  // ---- Localization ----
  // Strings come from _locales/<lang>/messages.json (chrome.i18n). Counts use the
  // UI language's plural rules: keys are suffixed _one / _other (and _few / _many where needed).
  const UI_LANG = chrome.i18n.getUILanguage();
  const PLURAL = new Intl.PluralRules(UI_LANG);

  function msg(key, subs) {
    return chrome.i18n.getMessage(key, subs) || key;
  }

  // Pick the plural form of key for n; fall back to _other, then to the bare key.
  function countMsg(key, n, subs) {
    const form = PLURAL.select(n);
    return chrome.i18n.getMessage(`${key}_${form}`, subs) ||
      chrome.i18n.getMessage(`${key}_other`, subs) ||
      msg(key, subs);
  }

  // "3 images" / "1 image", in the UI language
  function imageText(n) {
    return countMsg('imageCount', n, [String(n)]);
  }

  // Fill every element marked with data-i18n* from the messages
  function applyI18n() {
    document.documentElement.lang = UI_LANG;
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      node.textContent = msg(node.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((node) => {
      node.title = msg(node.getAttribute('data-i18n-title'));
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((node) => {
      node.setAttribute('aria-label', msg(node.getAttribute('data-i18n-aria-label')));
    });
  }

  const GEMINI_ITEM_LABEL = (n) => msg('imageLabel', [String(n)]);

  const el = {
    summary: document.getElementById('summary'),
    refresh: document.getElementById('refresh'),
    notice: document.getElementById('notice'),
    noticeText: document.getElementById('noticeText'),
    openGemini: document.getElementById('openGemini'),
    selectAll: document.getElementById('selectAll'),
    scan: document.getElementById('scan'),
    progress: document.getElementById('progress'),
    progressText: document.getElementById('progressText'),
    cancelScan: document.getElementById('cancelScan'),
    grid: document.getElementById('grid'),
    status: document.getElementById('status'),
    removeLogo: document.getElementById('removeLogo'),
    download: document.getElementById('download')
  };

  // ---- State ----
  let images = [];              // [{ thumb, url }] shown in the grid
  let tileEls = [];             // tile element for each image, same index
  const selected = new Set();   // full-size URLs that are selected
  let onGemini = false;         // the active tab is a Gemini page
  let mode = null;              // null | 'read' | 'scan' | 'download'
  let pendingReload = false;    // a reload was requested while busy; run it after
  let lastIdx = null;           // last clicked tile, for shift-click ranges
  let scanTabId = null;         // tab being scanned, so Stop can reach it
  let listTabId = null;         // tab the current list came from (chat images are read from it)

  // Thumbnail cache (data URL) keyed by full-size URL, and the thumbnail load queue
  const thumbCache = new Map();
  let thumbQueue = [];
  let activeThumbs = 0;

  const busy = () => mode !== null;

  // ---- Cleaning options (persisted in the extension page's localStorage) ----
  const CLEAN_KEY = 'gidCleanSettings';

  function cleanOptions() {
    // Check if removeLogo is enabled
    if (!el.removeLogo.checked) {
      return { removeLogo: false, strength: 'off' };
    }

    // When removeLogo is checked, use optimized corner detection (no hang)
    return {
      removeLogo: true,
      strength: 'metadata'
    };
  }

  function saveCleanOptions() {
    try {
      localStorage.setItem(CLEAN_KEY, JSON.stringify({ removeLogo: el.removeLogo.checked }));
    } catch (e) {
      // storage unavailable; settings just do not persist
    }
  }

  function loadCleanOptions() {
    try {
      const saved = JSON.parse(localStorage.getItem(CLEAN_KEY) || 'null');
      el.removeLogo.checked = Boolean(saved && saved.removeLogo);
    } catch (e) {
      // ignore malformed settings
    }
  }

  function setStatus(text, kind) {
    el.status.textContent = text;
    el.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function showNotice(text, withOpenButton) {
    el.noticeText.textContent = text;
    el.openGemini.hidden = !withOpenButton;
    el.notice.hidden = false;
  }

  function hideNotice() {
    el.notice.hidden = true;
  }

  // Refresh every control from the current state. Call after any change.
  function updateUI() {
    const n = selected.size;
    const total = images.length;

    // Summary line
    if (!onGemini) el.summary.textContent = msg('summaryNotGemini');
    else if (total === 0) el.summary.textContent = msg('summaryNone');
    else el.summary.textContent = msg('summaryFull', [imageText(total), String(n)]);

    // Select all
    el.selectAll.disabled = busy() || total === 0;
    el.selectAll.checked = total > 0 && n === total;
    el.selectAll.indeterminate = n > 0 && n < total;

    // Buttons
    el.refresh.disabled = busy();
    el.scan.disabled = busy() || !onGemini;
    el.progress.hidden = mode !== 'scan';

    // Cleaning options are snapshotted when a download/copy starts
    el.removeLogo.disabled = busy();

    // Download
    if (mode === 'download') {
      el.download.textContent = msg('downloading');
      el.download.disabled = true;
    } else if (n === 0) {
      el.download.textContent = msg('selectToDownload');
      el.download.disabled = true;
    } else if (n > GIDUtils.MAX_BATCH) {
      el.download.textContent = msg('selectUpTo', [String(GIDUtils.MAX_BATCH)]);
      el.download.disabled = true;
    } else {
      el.download.textContent = countMsg('downloadCount', n, [String(n)]);
      el.download.disabled = busy();
    }
  }

  // Update each tile's look from the selection set.
  function syncTiles() {
    tileEls.forEach((tile, i) => {
      const on = selected.has(images[i].url);
      tile.classList.toggle('selected', on);
      tile.setAttribute('aria-checked', String(on));
    });
    updateUI();
  }

  // ---- Thumbnails: the background script loads them and returns data URLs ----
  function loadThumb(item, img) {
    if (!item.thumb) {
      img.closest('.tile').classList.add('broken');
      return;
    }
    // Chat images come with their preview already as a data URL
    if (item.thumb.startsWith('data:')) {
      img.src = item.thumb;
      return;
    }
    if (thumbCache.has(item.url)) {
      img.src = thumbCache.get(item.url);
      return;
    }
    thumbQueue.push({ item, img });
    pumpThumbs();
  }

  function pumpThumbs() {
    while (activeThumbs < THUMB_CONCURRENCY && thumbQueue.length > 0) {
      const { item, img } = thumbQueue.shift();
      activeThumbs++;
      chrome.runtime
        .sendMessage({ type: 'THUMB', url: item.thumb })
        .then((res) => {
          if (res && res.ok) {
            thumbCache.set(item.url, res.dataUrl);
            img.src = res.dataUrl;
          } else {
            img.closest('.tile').classList.add('broken');
          }
        })
        .catch(() => img.closest('.tile').classList.add('broken'))
        .finally(() => {
          activeThumbs--;
          pumpThumbs();
        });
    }
  }

  // Full-size image bytes as a data URL. Chat images come from the Gemini tab;
  // Library images are fetched by the background (it has the host permission).
  async function readFullDataUrl(item) {
    if (item.url.startsWith('blob:')) {
      if (listTabId === null) throw new Error('no tab');
      const got = await sendToTab(listTabId, 'FETCH_BLOBS', { urls: [item.url] });
      return got && got.files ? got.files[item.url] : null;
    }
    const res = await chrome.runtime.sendMessage({ type: 'THUMB', url: item.url });
    return res && res.ok ? res.dataUrl : null;
  }

  // Canvas with the given RGBA pixels.
  function canvasFromPixels(data, w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    return canvas;
  }

  // One JPEG encode/decode cycle (canvas has the codec; cleaner.js does not).
  async function jpegRoundTrip(data, w, h, quality) {
    const url = canvasFromPixels(data, w, h).toDataURL('image/jpeg', quality / 100);
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { data: ctx.getImageData(0, 0, w, h).data, w, h };
  }

  // Decode, clean and re-encode to PNG. PNG output guarantees the metadata
  // layers are gone; the optional logo/degradation layers work on the pixels.
  async function cleanDataUrl(dataUrl, opts) {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    let w = bitmap.width;
    let h = bitmap.height;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    let data = GIDCleaner.compositeOnWhite(ctx.getImageData(0, 0, w, h).data, w, h);
    if (opts.removeLogo) data = GIDCleaner.removeLogo(data, w, h).data;
    if (opts.strength !== 'off' && opts.strength !== 'metadata') {
      const out = await GIDCleaner.degrade(data, w, h, opts.strength, { seed: 42, jpeg: jpegRoundTrip });
      data = out.data;
      w = out.w;
      h = out.h;
    }
    return canvasFromPixels(data, w, h).toDataURL('image/png');
  }

  // Read a full-size image, apply the chosen cleaning, and return PNG bytes
  // (the clipboard accepts image/png).
  async function fullImagePng(item) {
    let dataUrl = await readFullDataUrl(item);
    if (!dataUrl) throw new Error('could not read image');
    const opts = cleanOptions();
    if (GIDCleaner.cleaningActive(opts)) dataUrl = await cleanDataUrl(dataUrl, opts);
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png');
    });
  }

  // Fallback copy for browsers without ClipboardItem image writes (older Firefox):
  // answer the copy event with the PNG bytes.
  async function copyImageLegacy(item) {
    const blob = await fullImagePng(item);
    const onCopy = (e) => {
      e.preventDefault();
      e.clipboardData.setData('image/png', blob);
    };
    document.addEventListener('copy', onCopy);
    try {
      if (!document.execCommand('copy')) throw new Error('copy rejected');
    } finally {
      document.removeEventListener('copy', onCopy);
    }
  }

  async function copyImage(item) {
    const opts = cleanOptions();
    setStatus(GIDCleaner.cleaningActive(opts) ? msg('cleaningProgress', ['1', '1']) : msg('copying'));
    try {
      if (typeof ClipboardItem === 'undefined') throw new Error('ClipboardItem unsupported');
      // Pass a promise, so the clipboard write keeps the press gesture active
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': fullImagePng(item) })]);
      setStatus(msg('copied'), 'ok');
    } catch (e) {
      try {
        await copyImageLegacy(item);
        setStatus(msg('copied'), 'ok');
      } catch (e2) {
        setStatus(msg('copyFailed'), 'error');
      }
    }
  }

  // Click toggles one image; Shift+click selects everything between the last click and this one.
  function toggle(idx, shift) {
    const on = !selected.has(images[idx].url);
    const from = shift && lastIdx !== null ? Math.min(lastIdx, idx) : idx;
    const to = shift && lastIdx !== null ? Math.max(lastIdx, idx) : idx;
    for (let i = from; i <= to; i++) {
      if (on) selected.add(images[i].url);
      else selected.delete(images[i].url);
    }
    lastIdx = idx;
    syncTiles();
  }

  // Draw the grid. Each tile is a keyboard-accessible checkbox (role="checkbox").
  function render() {
    thumbQueue = [];
    tileEls = [];
    el.grid.textContent = '';

    if (images.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = onGemini ? msg('emptyOnGemini') : '';
      el.grid.appendChild(empty);
      updateUI();
      return;
    }

    images.forEach((item, idx) => {
      const tile = document.createElement('div');
      tile.className = 'tile';
      tile.setAttribute('role', 'checkbox');
      tile.setAttribute('tabindex', '0');
      tile.setAttribute('aria-label', GEMINI_ITEM_LABEL(idx + 1));

      const img = document.createElement('img');
      img.alt = '';
      tile.appendChild(img);

      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.setAttribute('aria-hidden', 'true');
      tile.appendChild(tick);

      // Hold for 0.5 s to copy the full-size image. A quick click still selects it.
      let holdTimer = null;
      let held = false;
      tile.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        held = false;
        holdTimer = setTimeout(() => {
          held = true;
          copyImage(images[idx]);
        }, HOLD_MS);
      });
      const cancelHold = () => {
        clearTimeout(holdTimer);
        holdTimer = null;
      };
      tile.addEventListener('pointerup', cancelHold);
      tile.addEventListener('pointerleave', cancelHold);
      tile.addEventListener('pointercancel', cancelHold);
      tile.addEventListener('click', (e) => {
        if (held) {
          held = false;
          return;
        }
        toggle(idx, e.shiftKey);
      });
      tile.title = msg('tileTitle');
      tile.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          toggle(idx, e.shiftKey);
        }
      });

      tileEls.push(tile);
      el.grid.appendChild(tile);
      loadThumb(item, img);
    });

    syncTiles();
  }

  function applyImages(list) {
    images = Array.isArray(list) ? list : [];
    // Keep the selection for images that are still on the page
    const urls = new Set(images.map((x) => x.url));
    for (const u of [...selected]) {
      if (!urls.has(u)) selected.delete(u);
    }
    lastIdx = null;
    render();
  }

  function clearPageState() {
    images = [];
    selected.clear();
    lastIdx = null;
    render();
  }

  // Send a message to the content script. A tab opened before the extension was installed
  // or reloaded has no content script yet: inject it with chrome.scripting and retry once.
  async function sendToTab(tabId, type, extra) {
    const msgBody = Object.assign({ type }, extra || {});
    try {
      return await chrome.tabs.sendMessage(tabId, msgBody);
    } catch (e) {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['utils.js', 'content.js'] });
      return await chrome.tabs.sendMessage(tabId, msgBody);
    }
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }

  // Run queued work once the current job ends.
  function finish() {
    mode = null;
    scanTabId = null;
    updateUI();
    if (pendingReload) {
      pendingReload = false;
      readPage();
    }
  }

  // Quick read: list what is on screen. Does not scroll the page.
  async function readPage() {
    if (busy()) {
      pendingReload = true;
      return;
    }
    mode = 'read';
    updateUI();
    try {
      const tab = await getActiveTab();
      onGemini = Boolean(tab && tab.url && tab.url.startsWith(GEMINI_PREFIX));
      if (!onGemini) {
        clearPageState();
        showNotice(msg('noticeNotGemini'), true);
        setStatus('');
        return;
      }
      const res = await sendToTab(tab.id, 'GET_IMAGES');
      listTabId = tab.id;
      hideNotice();
      applyImages(res && res.images);
      setStatus(images.length ? '' : msg('nothingFound'));
    } catch (e) {
      onGemini = true;
      clearPageState();
      showNotice(msg('noticeCantRead'), false);
      setStatus('');
    } finally {
      finish();
    }
  }

  // Full scan: scroll the page to load every image. Slower; can be stopped.
  async function scanPage() {
    if (busy()) return;
    const tab = await getActiveTab();
    if (!tab || !tab.url || !tab.url.startsWith(GEMINI_PREFIX)) return;

    mode = 'scan';
    scanTabId = tab.id;
    el.progressText.textContent = msg('scrollingPage');
    setStatus('');
    updateUI();
    try {
      const res = await sendToTab(tab.id, 'SCAN_ALL');
      if (res && res.error) throw new Error(res.error);
      listTabId = tab.id;
      hideNotice();
      applyImages(res && res.images);
      const n = images.length;
      if (res && res.cancelled) setStatus(msg('stoppedFound', [imageText(n)]));
      else setStatus(n ? msg('foundText', [imageText(n)]) : msg('noImagesOnPage'), n ? 'ok' : '');
    } catch (e) {
      setStatus(msg('scanFailed'), 'error');
    } finally {
      finish();
    }
  }

  function stopScan() {
    if (mode !== 'scan' || scanTabId === null) return;
    chrome.tabs.sendMessage(scanTabId, { type: 'SCAN_CANCEL' }).catch(() => {});
    el.progressText.textContent = msg('stopping');
  }

  async function downloadSelected() {
    if (busy() || selected.size === 0 || selected.size > GIDUtils.MAX_BATCH) return;
    mode = 'download';
    setStatus('');
    updateUI();
    try {
      // Keep the display order when numbering files
      const chosen = images.filter((x) => selected.has(x.url));
      const blobUrls = chosen.map((x) => x.url).filter((u) => u.startsWith('blob:'));

      // Chat images must be read from the Gemini tab first
      let files = {};
      if (blobUrls.length) {
        if (listTabId === null) throw new Error('reload the Gemini tab and try again');
        const got = await sendToTab(listTabId, 'FETCH_BLOBS', { urls: blobUrls });
        files = (got && got.files) || {};
      }

      const opts = cleanOptions();
      const cleaning = GIDCleaner.cleaningActive(opts);
      const date = new Date();
      const pending = [];
      let skipped = 0;
      let cleaned = 0;
      for (const x of chosen) {
        let data = x.url.startsWith('blob:') ? files[x.url] : x.url;
        if (!data) { skipped++; continue; }
        if (cleaning) {
          try {
            const dataUrl = data.startsWith('data:') ? data : await readFullDataUrl(x);
            if (!dataUrl) { skipped++; continue; }
            cleaned++;
            setStatus(msg('cleaningProgress', [String(cleaned), String(chosen.length)]));
            data = await cleanDataUrl(dataUrl, opts);
          } catch (e) {
            skipped++;
            continue;
          }
        }
        pending.push(data);
      }
      const items = pending.map((data, i) => {
        const isData = data.startsWith('data:');
        const ext = isData ? GIDUtils.extFromDataUrl(data) : 'png';
        const url = isData ? data : GIDUtils.toFullUrl(data);
        return { url, filename: GIDUtils.makeFilename(i, date, ext) };
      });

      const res = items.length
        ? await chrome.runtime.sendMessage({ type: 'DOWNLOAD', items })
        : { ok: true, started: 0, failed: 0 };
      if (res && res.ok) {
        const where = msg('savedTo');
        const failed = (res.failed || 0) + skipped;
        if (failed) {
          setStatus(msg('savedPartial', [where, String(res.started), String(failed)]), 'error');
        } else {
          setStatus(msg('savedAll', [where, imageText(res.started)]), 'ok');
        }
        // Clear the selection after a successful download, so a second click does not download the same images again
        selected.clear();
        syncTiles();
      } else {
        setStatus(res && res.error ? msg('downloadFailedWith', [res.error]) : msg('downloadFailed'), 'error');
      }
    } catch (e) {
      setStatus(msg('downloadFailedWith', [e.message]), 'error');
    } finally {
      finish();
    }
  }

  // ---- Events ----
  el.refresh.addEventListener('click', readPage);
  el.scan.addEventListener('click', scanPage);
  el.cancelScan.addEventListener('click', stopScan);
  el.download.addEventListener('click', downloadSelected);
  el.openGemini.addEventListener('click', () => {
    chrome.tabs.create({ url: GEMINI_HOME });
  });
  el.selectAll.addEventListener('change', () => {
    if (el.selectAll.checked) {
      for (const x of images) selected.add(x.url);
    } else {
      selected.clear();
    }
    syncTiles();
  });
  el.removeLogo.addEventListener('change', saveCleanOptions);

  // Progress messages from the content script
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!message || !sender || sender.id !== chrome.runtime.id) return false;
    if (message.type === 'SCAN_PROGRESS' && mode === 'scan') {
      el.progressText.textContent = msg('scrollingCount', [imageText(message.count)]);
    }
    return false;
  });

  // Switching tabs or finishing a page load re-reads the list of the active tab
  chrome.tabs.onActivated.addListener(readPage);
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if (info.status === 'complete' && tab.active) readPage();
  });

  loadCleanOptions();
  applyI18n();
  updateUI();
  readPage();
})();
