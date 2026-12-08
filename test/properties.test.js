// Property tests: each one states an invariant that a past bug broke, or that the code relies on.
// Randomised with a fixed seed, so every run checks the same 1000 inputs. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'utils.js'), 'utf8');
const sandbox = { URL };
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const U = sandbox.GIDUtils;

// Deterministic PRNG (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const N = 1000;
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const token = (r, n) => Array.from({ length: n }, () => pick(r, CHARS)).join('');
const ANY = 'ab./\\:*?"<>|\x00\x1f %=.';
const anyString = (r) => Array.from({ length: Math.floor(r() * 30) }, () => pick(r, ANY)).join('');

// Bug: lh3.google.com was rejected (fixed in 1.2.1). Invariant: the allowed hosts and /gg/ path are accepted.
test('property: every /gg/ image URL on an allowed host is accepted', () => {
  const r = rng(1);
  for (let i = 0; i < N; i++) {
    const host = pick(r, ['lh3.google.com', 'lh3.googleusercontent.com']);
    const sizes = ['', '=w160-h160-c-rw-v1', '=s0', '=s64'];
    const u = `https://${host}/gg/${token(r, 1 + Math.floor(r() * 40))}${pick(r, sizes)}`;
    assert.equal(U.isAllowedImageUrl(u), true, u);
  }
});

// Invariant: nothing outside the allowlist is accepted (host, scheme, path).
test('property: other hosts, schemes or paths are never accepted', () => {
  const r = rng(2);
  for (let i = 0; i < N; i++) {
    const host = pick(r, ['evil.example.com', 'lh3.google.com.evil.io', 'gemini.google.com', 'lh3.google.co', 'x.lh3.google.com']);
    const u = `https://${host}/gg/${token(r, 10)}`;
    assert.equal(U.isAllowedImageUrl(u), false, u);
    const p = `https://lh3.google.com/${pick(r, ['a', 'avatar', 'ogw', 'gg-x', ''])}/${token(r, 8)}`;
    if (!p.includes('/gg/')) assert.equal(U.isAllowedImageUrl(p), false, p);
  }
});

// Bug: a URL with no size suffix was left as-is and served as a small default image.
// Invariant: toFullUrl always returns a URL whose last segment ends in "=s0", and is idempotent.
test('property: toFullUrl ends with =s0 and is idempotent', () => {
  const r = rng(3);
  for (let i = 0; i < N; i++) {
    const base = `https://lh3.google.com/gg/${token(r, 1 + Math.floor(r() * 40))}`;
    const suffix = pick(r, ['', '=w160-h160-c-rw-v1', '=s400', '=w1024-h768']);
    const u = base + suffix;
    const full = U.toFullUrl(u);
    assert.ok(full.endsWith('=s0'), full);
    assert.equal(U.toFullUrl(full), full, 'idempotent');
  }
});

// Bug (path traversal class): filenames must never escape the download folder.
// Invariant: sanitizeFilename output has no "..", no backslash, no leading "/", no Windows-invalid characters.
test('property: sanitizeFilename output is always a safe relative path', () => {
  const r = rng(4);
  for (let i = 0; i < N; i++) {
    const out = U.sanitizeFilename(anyString(r));
    assert.ok(!out.includes('..'), out);
    assert.ok(!out.includes('\\'), out);
    assert.ok(!out.startsWith('/'), out);
    assert.ok(!/[<>:"|?*\x00-\x1f]/.test(out), out);
    assert.ok(out.length > 0, 'non-empty');
  }
});

// Bug: chat images (blob:) were rejected. Security boundary: the background only accepts Gemini image URLs
// and real image data URLs. Invariant: any other scheme or data type is rejected.
test('property: isDownloadableUrl only accepts Gemini image URLs and image data URLs', () => {
  const r = rng(5);
  const types = ['png', 'jpeg', 'webp', 'gif'];
  for (let i = 0; i < N; i++) {
    const good = `data:image/${pick(r, types)};base64,${token(r, 12)}`;
    assert.equal(U.isDownloadableUrl(good), true, good);
    const bad = pick(r, [
      `data:text/html;base64,${token(r, 8)}`,
      `data:image/svg+xml;base64,${token(r, 8)}`,
      `javascript:${anyString(r)}`,
      `blob:https://gemini.google.com/${token(r, 8)}`,
      `file:///${anyString(r)}`,
      `http://lh3.google.com/gg/${token(r, 8)}`
    ]);
    assert.equal(U.isDownloadableUrl(bad), false, bad);
  }
});

// Invariant: file numbering inside a batch is 001, 002, ... with no gaps and the right extension.
test('property: makeFilename numbers consecutively and keeps the extension', () => {
  const r = rng(6);
  const date = new Date(2026, 11, 8, 11, 18, 0);
  for (let i = 0; i < N; i++) {
    const idx = Math.floor(r() * 500);
    const ext = pick(r, ['png', 'jpg', 'webp', 'gif']);
    const name = U.makeFilename(idx, date, ext);
    assert.equal(name, `gemini-images/gemini_20261208-111800_${String(idx + 1).padStart(3, '0')}.${ext}`);
  }
});

// Counterexample found by probing: a token containing "=" lost its tail, because any text after the last "=" was read as a size.
// Fixed: only "=s/w/h<digit>..." is a size now. Known limit: a token whose "=" part itself looks like "=s3..." cannot be
// told apart from a size, so the generator below avoids that shape. Invariant: the token part is never changed.
test('property: toFullUrl keeps the token, even when it contains "="', () => {
  const r = rng(7);
  for (let i = 0; i < N; i++) {
    const second = `${pick(r, ['x', 'Q', 'z', 'K'])}${token(r, 5)}`;
    const tokenPart = `${token(r, 6)}=${second}`;
    const suffix = pick(r, ['', '=w160-h160-c-rw-v1', '=s64-c', '=s0']);
    const full = U.toFullUrl(`https://lh3.google.com/gg/${tokenPart}${suffix}`);
    assert.ok(full.startsWith(`https://lh3.google.com/gg/${tokenPart}`), full);
    assert.ok(full.endsWith('=s0'), full);
  }
});
