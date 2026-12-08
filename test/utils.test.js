// Tests for utils.js. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'utils.js'), 'utf8');
// The vm context has no URL class by default, so pass Node's URL in (browsers already provide it)
const sandbox = { URL };
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const U = sandbox.GIDUtils;

const GG = 'https://lh3.googleusercontent.com/gg/AJWXabc123=w160-h160-c-rw-v1';

test('isAllowedImageUrl accepts Gemini Media images only', () => {
  assert.equal(U.isAllowedImageUrl(GG), true);
  assert.equal(U.isAllowedImageUrl('http://lh3.googleusercontent.com/gg/abc'), false);
  assert.equal(U.isAllowedImageUrl('https://lh3.googleusercontent.com/a/avatar=s64'), false);
  assert.equal(U.isAllowedImageUrl('https://evil.example.com/gg/abc'), false);
  assert.equal(U.isAllowedImageUrl('javascript:alert(1)'), false);
  assert.equal(U.isAllowedImageUrl(''), false);
  assert.equal(U.isAllowedImageUrl(undefined), false);
});

test('toFullUrl replaces the trailing size parameter with =s0', () => {
  assert.equal(U.toFullUrl(GG), 'https://lh3.googleusercontent.com/gg/AJWXabc123=s0');
});

test('toFullUrl appends =s0 when the URL has no size parameter', () => {
  const plain = 'https://lh3.googleusercontent.com/gg/AJWXabc123';
  assert.equal(U.toFullUrl(plain), plain + '=s0');
});

test('isAllowedImageUrl accepts lh3.google.com, the host Gemini Library actually uses', () => {
  const lib = 'https://lh3.google.com/gg/AJWXcNfwt4V2b_2LZm0WhN2-BHg8LNCk=w160-h160-c-rw-v1';
  assert.equal(U.isAllowedImageUrl(lib), true);
  assert.equal(U.toFullUrl(lib), 'https://lh3.google.com/gg/AJWXcNfwt4V2b_2LZm0WhN2-BHg8LNCk=s0');
  assert.equal(U.isAllowedImageUrl('https://lh3.google.com/a/avatar=s64'), false);
  assert.equal(U.isAllowedImageUrl('https://lh3.google.com.evil.example/gg/abc'), false);
});

test('sanitizeFilename removes traversal and invalid characters', () => {
  assert.equal(U.sanitizeFilename('../../evil.png'), '_/_/evil.png');
  assert.equal(U.sanitizeFilename('a<b>.png'), 'a_b_.png');
  assert.equal(U.sanitizeFilename('/abs.png'), 'abs.png');
  assert.equal(U.sanitizeFilename(''), 'image.png');
  assert.equal(U.sanitizeFilename('dir/'), 'dir/image.png');
});

test('makePrefix formats local time as gemini_YYYYMMDD-HHMMSS', () => {
  assert.equal(U.makePrefix(new Date(2026, 11, 3, 15, 47, 5)), 'gemini_20261203-154705');
});


test('isDownloadableUrl accepts Gemini Media URLs and image data URLs, nothing else', () => {
  assert.equal(U.isDownloadableUrl(GG), true);
  assert.equal(U.isDownloadableUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(U.isDownloadableUrl('data:image/jpeg;base64,/9j/'), true);
  assert.equal(U.isDownloadableUrl('data:text/html;base64,PGgxPg=='), false);
  assert.equal(U.isDownloadableUrl('blob:https://gemini.google.com/af1bc196'), false);
  assert.equal(U.isDownloadableUrl('https://evil.example.com/x.png'), false);
});

test('extFromDataUrl maps image types to file extensions', () => {
  assert.equal(U.extFromDataUrl('data:image/png;base64,AAA='), 'png');
  assert.equal(U.extFromDataUrl('data:image/jpeg;base64,AAA='), 'jpg');
  assert.equal(U.extFromDataUrl('data:image/webp;base64,AAA='), 'webp');
  assert.equal(U.extFromDataUrl(''), 'png');
});

test('makeFilename numbers files from 001 and uses the extension', () => {
  const date = new Date(2026, 11, 8, 11, 18, 0);
  assert.equal(U.makeFilename(0, date, 'png'), 'gemini-images/gemini_20261208-111800_001.png');
  assert.equal(U.makeFilename(9, date, 'jpg'), 'gemini-images/gemini_20261208-111800_010.jpg');
});
