# Notes for AI assistants

## Current state (2026-12-16)

- Version **1.7.0** adds image provenance cleaning. 
- Chrome Web Store: 1.6.0 submitted, status **Pending review**. The listing and package are locked.
  If you need to change them, the review must be cancelled first (dashboard > "View more menu options" > "Cancel review").
- Store item ID: `opgjekglhohofjeabpbhaoomkikbkjan`. The publisher account is `trinhnv`.
- The 1.7.0 zip will be at `dist/gemini-image-downloader-1.7.0.zip`, built with `npm run package`.
- **Firefox (AMO): 1.6.0 submitted 2026-12-16, status Awaiting Review.** Listing slug
  `gemini-image-downloader`
  (https://addons.mozilla.org/en-US/firefox/addon/gemini-image-downloader/),
  categories Download Management + Photos, Music & Videos.
  Gecko id `gemini-image-downloader@trinhnv` is **permanent** — never change it.
  The Firefox manifest is generated at build time from `manifest.json` by
  `scripts/package-firefox.ps1` (`npm run package:firefox` →
  `dist-firefox/gemini-image-downloader-<version>.zip` + staging in
  `dist-firefox/src/`). Lint it with `npm run lint:firefox` (expect 0 errors;
  the 2 `sidePanel` warnings are the guarded Chrome-only branch in
  `background.js`). Future Firefox uploads can go through the sibling
  `store-publisher` project (`--target firefox --only gemini-image-downloader`)
  once AMO API keys are in its `.env`.
- This folder is **not a git repository**. The changes are not committed, merged or pushed.
  Do not commit or push unless the user asks for it in this session.

## What changed in 1.7.0

1. **Image cleaner UI.** The sidepanel footer now has controls for `cleaner.js`:
   - `removeLogo` checkbox: remove the Gemini sparkle in the bottom-right corner.
   - `cleanStrength` dropdown: preset watermark degradation levels (Off, Metadata only, Light, Medium, Strong).
   These integrate with the existing download flow: when selected, images are cleaned as they're saved.
2. **Localization.** Added 8 new message keys to all 10 locale files:
   `cleanHint`, `cleanRemoveLogo`, `cleanLabel`, `cleanOff`, `cleanMetadata`, `cleanMild`, `cleanMedium`, `cleanStrong`.
3. **Tests.** `test/cleaner.test.js` tests the core image transformation functions in `cleaner.js`:
   pixel compositing, resampling, filtering, and noise degradation.
   Run `npm test` (now 44 tests total).

## What changed in 1.6.0

1. **i18n.** `manifest.json` has `default_locale: "en"`, and `name`, `description` and `action.default_title`
   use `__MSG_…__` keys. The messages live in `_locales/<locale>/messages.json` for en, vi, es, fr, de,
   pt_BR, id, ja, ko and zh_CN.
2. **UI strings.** `sidepanel.html` uses `data-i18n*` attributes, and `sidepanel.js` reads strings through
   `chrome.i18n`. Counts use `Intl.PluralRules(chrome.i18n.getUILanguage())` with `_one` / `_other` keys.
   Do not put `chrome.i18n` calls in `utils.js`, because the Node tests load it through `vm`.
3. **Bug fix.** The empty-state text used to say "Find all images", but the button says "Load all".
   Both now use the same message key.
4. **Packaging.** `scripts/package.ps1` adds every file under `_locales/`. Without this the zip fails
   `default_locale`.
5. **Tests.** `test/i18n.test.js` checks that every locale has the same keys as `en`, that placeholders match,
   that the summary (`extDesc`) is at most 132 characters, and that plural pairs exist.
   Run `npm test`.
6. **Store listing.** Descriptions are set for all 10 languages. Category is **Tools**.
   The Privacy justifications for sidePanel, scripting and host permissions were rewritten to match the code.

## Rules when you change this project

- When you add or change a user-visible string, add the key to **all 10** locale files. `npm test` checks this.
- Write JSON with `encoding='utf-8'` or with Node's `fs`. On this Windows machine, a default encoding breaks Vietnamese.
- Keep each `extDesc` within 132 characters. Chrome shows it as the store summary.
- If you change a permission or the way it is used, update the Privacy justification in the dashboard too.
- The `gemini-images` folder name and the filename format are paths, so do not translate them.

## Open items (not done)

- The name "Gemini Image Downloader" starts with "Gemini". It could look like a Google product.
  Consider "Image Downloader for Gemini". This is the user's decision.
- The Homepage URL is `gemini-image-downloader-privacy-trinhnv.vercel.app`, the same as the privacy page.
  It should be a separate landing page.
- The translations were written without a native speaker reviewing them. Review ja, ko, zh_CN and pt_BR first.
- The screenshots and promo tiles are still in English. The promo video is empty.
- The Vietnamese, Japanese and Korean UIs have not been tested in Chrome set to that language.
- Russian is not included. It needs 3 plural forms (`_one`, `_few`, `_many`) and the same key set.
