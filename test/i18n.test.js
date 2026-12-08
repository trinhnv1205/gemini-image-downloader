// Checks the localization files. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOCALES_DIR = path.join(ROOT, '_locales');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

const locales = fs.readdirSync(LOCALES_DIR).filter((d) =>
  fs.statSync(path.join(LOCALES_DIR, d)).isDirectory()
);
const load = (loc) => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, loc, 'messages.json'), 'utf8'));
const messages = Object.fromEntries(locales.map((loc) => [loc, load(loc)]));
const en = messages.en;

// Chrome's Web Store limits: name 45 chars, summary (manifest description) 132 chars
const NAME_MAX = 45;
const SUMMARY_MAX = 132;

test('default_locale is set and has a messages.json', () => {
  assert.equal(manifest.default_locale, 'en');
  assert.ok(messages.en, 'en/messages.json must exist');
});

test('manifest only uses __MSG_ keys that exist in every locale', () => {
  const fields = [manifest.name, manifest.description, manifest.action.default_title];
  for (const value of fields) {
    const m = /^__MSG_(\w+)__$/.exec(value);
    assert.ok(m, `manifest field should be a __MSG_ key, got "${value}"`);
    for (const loc of locales) {
      assert.ok(messages[loc][m[1]], `${loc} is missing ${m[1]}`);
    }
  }
});

test('every locale has the same keys as en', () => {
  const keys = Object.keys(en).sort();
  for (const loc of locales) {
    assert.deepEqual(Object.keys(messages[loc]).sort(), keys, `${loc} key set differs from en`);
  }
});

test('every message is a non-empty string', () => {
  for (const loc of locales) {
    for (const [key, entry] of Object.entries(messages[loc])) {
      assert.equal(typeof entry.message, 'string', `${loc}.${key}`);
      assert.ok(entry.message.trim().length > 0, `${loc}.${key} is empty`);
    }
  }
});

test('placeholders match en for every locale', () => {
  const placeholders = (s) => (s.match(/\$\d+/g) || []).sort().join(',');
  for (const loc of locales) {
    for (const key of Object.keys(en)) {
      if (!messages[loc][key]) continue;
      assert.equal(
        placeholders(messages[loc][key].message),
        placeholders(en[key].message),
        `${loc}.${key} placeholders differ from en`
      );
    }
  }
});

test('name and summary fit the Web Store limits in every locale', () => {
  assert.ok(manifest.name && NAME_MAX > 0);
  for (const loc of locales) {
    const summary = messages[loc].extDesc.message;
    assert.ok(summary.length <= SUMMARY_MAX, `${loc} summary is ${summary.length} chars (max ${SUMMARY_MAX})`);
    assert.ok(messages[loc].extName.message.length <= NAME_MAX, `${loc} name too long`);
  }
});

test('plural pairs exist for every locale that needs them', () => {
  for (const loc of locales) {
    for (const base of ['imageCount', 'downloadCount']) {
      assert.ok(messages[loc][`${base}_one`], `${loc} missing ${base}_one`);
      assert.ok(messages[loc][`${base}_other`], `${loc} missing ${base}_other`);
    }
  }
});

test('package script includes _locales', () => {
  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'package.ps1'), 'utf8');
  assert.match(script, /_locales/);
});
