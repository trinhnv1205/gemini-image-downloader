# Gemini Image Downloader

<p align="center">
  <img src="icons/icon128.png" width="112" height="112" alt="Gemini Image Downloader icon">
</p>

<p align="center"><b>Download all your Gemini images in a few clicks.</b></p>

<p align="center">
  Pick the images you want in the Side Panel, hit <b>Download</b> — done.
  You get the <b>full-size originals</b>, saved to <code>Downloads/gemini-images/</code>.
  No right-clicking every picture one by one. No account. Nothing leaves your browser.
</p>
<p align="center">
  Chrome & Firefox extension (Manifest V3) · 10 languages · Requires Chrome 116+ / Firefox 142+
</p>

## Screenshots

![Gemini page with the Side Panel listing images, 6 selected](images/screenshot-1-hero.png)

![How it works: open Gemini, click the icon, select and download](images/screenshot-2-how-it-works.png)

![Full-size files saved to Downloads/gemini-images with timestamped names](images/screenshot-3-full-size.png)

![Hold a thumbnail to copy the full-size image to the clipboard](images/screenshot-4-hold-to-copy.png)

![Private by design: no data collection, runs only on Gemini](images/screenshot-5-privacy.png)

## Features

- **Select & download** — tick any images in the Side Panel, or **Select all**, then download them in one go.
- **Load all** — scrolls the page for you to find every image, including older ones in long chats and large Libraries.
- **Full-size files** — Library images download as the original file (`=s0`); chat images are saved full-size as PNG.
- **Hold to copy** — hold a thumbnail for half a second to copy the full-size image to your clipboard.
- **Image cleaner** — optional: strip metadata, remove the Gemini sparkle logo, or degrade invisible watermarks (SynthID-style) before saving. Choose Off, Metadata only, Light, Medium, or Strong degradation.
- **10 languages** — English, Tiếng Việt, Español, Français, Deutsch, Português (Brasil), Bahasa Indonesia, 日本語， 한국어， 中文（简体）. The UI follows your Chrome language.
- **Private by design** — runs only on `gemini.google.com`, downloads only from Google's `lh3` image hosts, collects nothing. See [PRIVACY.md](PRIVACY.md).

## Install (developer mode)

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select this folder (`gemini-addon`).
5. If a Gemini page was already open before installing, reload it.

Then open [Gemini](https://gemini.google.com/app), sign in, and click the extension icon to open the Side Panel.

Firefox: install from the Firefox Add-ons listing, or load the Firefox build
(`npm run package:firefox`, then `about:debugging` → This Firefox → Load
Temporary Add-on → pick `dist-firefox/src/manifest.json`). The panel opens
from the extension's button in the left sidebar toolbar.

## How to use

1. Open a Gemini chat or your Library and sign in.
2. Click the extension icon — the Side Panel lists the images on the page.
3. Click images (or **Select all**) to choose them. Use **Load all** first on long chats / large Libraries.
4. Click **Download N images**. Files land in `Downloads/gemini-images/` as `gemini_YYYYMMDD-HHMMSS_NNN.png`.
5. Tip: **hold** a thumbnail to copy it to the clipboard instead of downloading.

Switching to another Gemini tab updates the list automatically. The **↻** button re-reads the current screen.

## Privacy

Nothing is sent anywhere — the extension only downloads Gemini image URLs through your own browser. Full details: [PRIVACY.md](PRIVACY.md).

## Permissions

| Permission | Why |
| --- | --- |
| `downloads` | Save the selected images to `Downloads/gemini-images/` |
| `sidePanel` | Show the image picker beside the Gemini page |
| `scripting` | Read the image list from the open Gemini tab |
| `clipboardWrite` | “Hold to copy” puts the full-size image on your clipboard |
| Host access `gemini.google.com`, `lh3.google.com`, `lh3.googleusercontent.com` | Read the page and download the images from Google's image hosts |

Security: the background script only accepts messages from this extension itself, and only downloads URLs on the `lh3.google.com` / `lh3.googleusercontent.com` hosts with a `/gg/` path.

## Project structure

| File | Role |
| --- | --- |
| `manifest.json` | Extension manifest: permissions, Side Panel, icons |
| `background.js` | Downloads files with `chrome.downloads` (up to 3 at a time) and fetches thumbnails for the Side Panel |
| `utils.js` | Shared helpers: URL checks, full-size URL conversion, file naming |
| `content.js` | Reads the image list on the Gemini page and exports chat images (draws nothing on the page) |
| `cleaner.js` | Image provenance cleaner: metadata strip, logo detection & inpaint, watermark degradation presets (mild / medium / strong) |
| `sidepanel.html` / `.css` / `.js` | Selection, download, and cleaner UI |
| `_locales/` | UI strings for 10 languages |
| `icons/` | Extension icons (16, 32, 48, 128 px) |
| `images/` | README demo screenshots |
| `test/` | Unit tests (`npm test`) |
| `scripts/package.ps1` | Builds the Chrome zip (`dist/`) |
| `scripts/package-firefox.ps1` | Builds the Firefox zip (`dist-firefox/`) from `manifest.json` |
| `PRIVACY.md` | Privacy policy |

## Development

```
npm test            # run unit tests (node --test)
npm run package     # build dist/gemini-image-downloader-<version>.zip (Windows PowerShell)
npm run package:firefox  # build dist-firefox/gemini-image-downloader-<version>.zip
npm run lint:firefox     # web-ext lint the Firefox build (dist-firefox/src)
```

## Limitations

- Only images currently on the page are listed (after scrolling to load them). Deleted Library images cannot be downloaded.
- Avatars, icons and images smaller than 100px are skipped.
- You must be signed in to Gemini in the browser.
- If Gemini changes its page structure or image URLs, `content.js` may need an update.

## Disclaimer

Gemini Image Downloader is an unofficial, independent extension. It is not affiliated with, endorsed, sponsored, or officially approved by Google. “Gemini” is a trademark of Google LLC.

## License

MIT — see [`LICENSE`](LICENSE).
