// Shared helpers for the content script, the background service worker and the Side Panel.
// Exposed as the global GIDUtils. Can be loaded in Node tests via vm.
var GIDUtils = (function () {
  'use strict';

  // Gemini Library serves images from lh3.google.com (verified on the live page); lh3.googleusercontent.com is also kept.
  const IMAGE_HOSTS = ['lh3.google.com', 'lh3.googleusercontent.com'];
  const IMAGE_PATH_PREFIX = '/gg/';
  const MIN_SIZE = 100;
  const MAX_BATCH = 500;
  const DOWNLOAD_FOLDER = 'gemini-images';

  // Only accept Gemini Media images. Prevents the extension from downloading arbitrary URLs.
  function isAllowedImageUrl(u) {
    try {
      const url = new URL(u);
      return url.protocol === 'https:' &&
        IMAGE_HOSTS.includes(url.hostname) &&
        url.pathname.startsWith(IMAGE_PATH_PREFIX);
    } catch (e) {
      return false;
    }
  }

  // Replace the trailing size parameter (e.g. "=w160-h160-c-rw-v1") with "=s0" to get the original image.
  // If the URL has no size parameter, append "=s0".
  // Only "=s<n>", "=w<n>" or "=h<n>" (plus options) count as a size, so a token that contains "=" is kept.
  function toFullUrl(u) {
    if (/=[swh]\d[^=\/]*$/.test(u)) return u.replace(/=[^=\/]*$/, '=s0');
    return u + '=s0';
  }

  function pad(n, width) {
    return String(n).padStart(width || 2, '0');
  }

  function makePrefix(date) {
    return `gemini_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
      `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  }

  // Clean up a download path: remove characters Windows forbids, remove "..", remove a leading "/".
  function sanitizeFilename(name) {
    let s = String(name || '')
      .replace(/[<>:"|?*\x00-\x1f]/g, '_')
      .replace(/\\/g, '/')
      .replace(/\.\.+/g, '_')
      .replace(/^\/+/, '');
    if (!s || s.endsWith('/')) s += 'image.png';
    return s;
  }

  // Chat images are blob: URLs that the page creates; the content script converts them to data URLs.
  // Accept only real image data URLs, so the background never downloads anything else.
  function isImageDataUrl(u) {
    return typeof u === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,/.test(u);
  }

  function isDownloadableUrl(u) {
    return isAllowedImageUrl(u) || isImageDataUrl(u);
  }

  function extFromDataUrl(u) {
    const m = /^data:image\/(png|jpeg|webp|gif);/.exec(u || '');
    if (!m) return 'png';
    return m[1] === 'jpeg' ? 'jpg' : m[1];
  }

  // Filename for the Nth file (0-based) of a batch: gemini-images/gemini_YYYYMMDD-HHMMSS_001.png
  function makeFilename(index, date, ext) {
    return sanitizeFilename(`${DOWNLOAD_FOLDER}/${makePrefix(date || new Date())}_${pad(index + 1, 3)}.${ext || 'png'}`);
  }

  return {
    IMAGE_HOSTS,
    MIN_SIZE,
    MAX_BATCH,
    isAllowedImageUrl,
    isImageDataUrl,
    isDownloadableUrl,
    extFromDataUrl,
    makeFilename,
    toFullUrl,
    pad,
    makePrefix,
    sanitizeFilename
  };
})();
