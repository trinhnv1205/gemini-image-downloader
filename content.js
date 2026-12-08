// Content script for gemini.google.com (chat and Library).
// Only provides the list of images to the Side Panel. It does not draw anything on the page.
//
// Two kinds of image appear on Gemini:
//  - Library images: https://lh3.google.com/gg/... (fetched by URL)
//  - Chat images: blob:https://gemini.google.com/... (made by the page, only readable from this page)
(function () {
  'use strict';

  // Prevent running twice when re-injected with chrome.scripting.
  if (window.__gidLoaded) return;
  window.__gidLoaded = true;

  const BLOB_PREFIX = 'blob:' + location.origin + '/';
  const THUMB_PX = 240;

  let scanCancelled = false;
  const blobThumbs = new Map(); // blob url -> thumbnail data URL (made once, reused)
  const blobEls = new Map();    // blob url -> the <img> that shows it (kept so it can still be exported)

  function isBlobUrl(u) {
    return typeof u === 'string' && u.startsWith(BLOB_PREFIX);
  }

  function bigEnough(img) {
    return img.naturalWidth >= GIDUtils.MIN_SIZE && img.naturalHeight >= GIDUtils.MIN_SIZE;
  }

  function isCandidate(img) {
    const src = img.currentSrc || img.src || '';
    if (isBlobUrl(src)) return bigEnough(img);
    return GIDUtils.isAllowedImageUrl(src) && bigEnough(img);
  }

  // Small JPEG preview of a blob image, drawn from the page's own <img>.
  function makeBlobThumb(img, src) {
    if (blobThumbs.has(src)) return blobThumbs.get(src);
    let thumb = null;
    try {
      const scale = Math.min(1, THUMB_PX / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      thumb = canvas.toDataURL('image/jpeg', 0.8);
    } catch (e) {
      thumb = null; // canvas refused: the tile will show "Failed to load"
    }
    blobThumbs.set(src, thumb);
    return thumb;
  }

  // Returns [{ thumb, url }]. url is the full-size image to download.
  // For chat images url is the blob: URL, and fetchBlobs() turns it into a file later.
  function getImages() {
    const seen = new Set();
    const images = [];
    for (const img of document.querySelectorAll('img')) {
      if (!isCandidate(img)) continue;
      const src = img.currentSrc || img.src;
      if (seen.has(src)) continue;
      seen.add(src);
      if (isBlobUrl(src)) {
        blobEls.set(src, img);
        images.push({ thumb: makeBlobThumb(img, src), url: src });
      } else {
        images.push({ thumb: src, url: GIDUtils.toFullUrl(src) });
      }
    }
    return images;
  }

  // Export chat images as full-size PNG data URLs. Gemini revokes the blob: URL after display,
  // so fetch() fails; instead the <img> that is already decoded is drawn at its natural size.
  // Returns { [blobUrl]: dataUrl }. Images that cannot be read are left out.
  function fetchBlobs(urls) {
    const out = {};
    for (const u of urls) {
      if (!isBlobUrl(u)) continue;
      const img = blobEls.get(u);
      if (!img || !img.complete || !img.naturalWidth) continue;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        out[u] = canvas.toDataURL('image/png');
      } catch (e) {
        // canvas refused this image; skip it
      }
    }
    return Promise.resolve(out);
  }

  // The list scrolls inside a child element (in the Library and in chats), not the window.
  // Find the nearest scrollable ancestor of the first image; if none, fall back to the window.
  function findScroller() {
    const firstImg = document.querySelector('img[src*="/gg/"], img[src^="blob:"]');
    let el = firstImg ? firstImg.parentElement : null;
    while (el && el !== document.body) {
      const s = getComputedStyle(el);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Tell the Side Panel how many images were found so far. Ignored if the panel is closed.
  function reportProgress(count) {
    chrome.runtime.sendMessage({ type: 'SCAN_PROGRESS', count }).catch(() => {});
  }

  // Scroll so Gemini lazy-loads more images. Collect into a Map at each step, because a
  // virtualized list can remove images that have scrolled out of view.
  // Stops when: the bottom is reached, 4 steps in a row find nothing new, the user presses Stop, or the page is 300 steps long.
  async function scanAll() {
    scanCancelled = false;
    const found = new Map();
    const collect = () => {
      const before = found.size;
      for (const img of getImages()) found.set(img.url, img);
      if (found.size !== before) reportProgress(found.size);
    };

    const scroller = findScroller();
    const startTop = scroller ? scroller.scrollTop : window.scrollY;
    const viewH = () => (scroller ? scroller.clientHeight : window.innerHeight);
    const setTop = (y) => {
      if (scroller) scroller.scrollTop = y;
      else window.scrollTo(0, y);
    };
    const currentTop = () => (scroller ? scroller.scrollTop : window.scrollY);
    const maxTop = () => (scroller ? scroller.scrollHeight : document.documentElement.scrollHeight);

    collect();
    setTop(0);
    await sleep(500);
    collect();

    let stableSteps = 0;
    let lastSize = found.size;
    for (let i = 0; i < 300 && stableSteps < 4 && !scanCancelled; i++) {
      const before = currentTop();
      setTop(before + Math.max(300, Math.round(viewH() * 0.8)));
      await sleep(700);
      collect();
      if (found.size > lastSize) {
        lastSize = found.size;
        stableSteps = 0;
      } else {
        stableSteps++;
      }
      // Reached the bottom and cannot scroll further
      if (currentTop() <= before && currentTop() + viewH() >= maxTop()) {
        stableSteps = Math.max(stableSteps, 2);
      }
    }

    collect();
    setTop(startTop);
    await sleep(300);
    collect();
    return { images: [...found.values()], cancelled: scanCancelled };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;
    if (message.type === 'GET_IMAGES') {
      sendResponse({ images: getImages() });
      return false;
    }
    if (message.type === 'SCAN_ALL') {
      scanAll()
        .then((result) => sendResponse({ images: result.images, cancelled: result.cancelled }))
        .catch((e) => sendResponse({ images: [], error: String((e && e.message) || e) }));
      return true;
    }
    if (message.type === 'FETCH_BLOBS') {
      fetchBlobs(Array.isArray(message.urls) ? message.urls : [])
        .then((files) => sendResponse({ files }))
        .catch((e) => sendResponse({ files: {}, error: String((e && e.message) || e) }));
      return true;
    }
    if (message.type === 'SCAN_CANCEL') {
      scanCancelled = true;
      return false;
    }
    return false;
  });
})();
