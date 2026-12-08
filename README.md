# Gemini Image Downloader

A Chrome extension (Manifest V3) that lets you select and download images you generated in the Gemini Library. The UI lives in the **Side Panel**.

## Installation

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`gemini-addon`).
4. If a Gemini page was already open before installing, reload it.

Requires Chrome 116 or later.

## Usage

1. Open Gemini (a chat at `https://gemini.google.com/app` or your Library) and sign in.
2. Click the extension icon to open the Side Panel.
3. The Side Panel lists the images on the page:
   - Click an image (or its checkbox) to select it.
   - **Select all** selects every image; click again to clear.
   - **Load all** scrolls the page to load every image, then lists them. Use it on long chats or large Libraries.
   - **Hold** an image for half a second to copy it to the clipboard (full size).
   - **↻** (Refresh) re-reads what is currently on screen.
4. Click **Download N images**.

When you switch to another Gemini tab, the list updates automatically.

## Where files are saved

Images are saved to `Downloads/gemini-images/` as `gemini_YYYYMMDD-HHMMSS_NNN.png`. Library images are the original full-size files (`=s0`). Chat images are saved at full size as PNG.

## Project structure

| File | Role |
|------|------|
| manifest.json | Extension manifest: permissions, Side Panel, icons |
| background.js | Downloads files with `chrome.downloads` (up to 3 at a time) and fetches thumbnails for the Side Panel |
| utils.js | Shared helpers: URL checks, full-size URL conversion, file naming |
| content.js | Reads the image list on the Gemini page, makes previews of chat images, exports chat images (draws nothing on the page) |
| sidepanel.html / .css / .js | Selection and download UI |
| icons/ | Extension icons (16, 32, 48, 128 px) |
| test/ | Unit tests for `utils.js` |
| scripts/package.ps1 | Builds the distributable zip |
| PRIVACY.md | Privacy policy |

## Development

```
npm test            # run unit tests (node --test)
npm run package     # build dist/gemini-image-downloader-<version>.zip (Windows PowerShell)
```

Security: the background script only accepts messages from this extension itself, and only downloads URLs on the `lh3.google.com` (or `lh3.googleusercontent.com`) host with a `/gg/` path.

## Limitations

- Only images currently on the page are listed (after scrolling to load them). Images deleted from the Library cannot be downloaded.
- Avatars and icons are skipped. Images smaller than 100px are skipped too.
- Gemini may change its DOM structure or image URL format. If that happens, update `content.js`.
- You must be signed in to Gemini in the browser.
- Nothing is sent anywhere. The extension only downloads Gemini image URLs through your own browser.
