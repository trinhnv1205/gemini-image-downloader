# Privacy Policy — Gemini Image Downloader

Last updated: 2026-12-08

## What the extension does with data

- The extension only reads the list of **Media** image URLs shown on `gemini.google.com`, so you can choose which images to download.
- Thumbnails and full-size images are downloaded **directly from your computer** to `lh3.google.com` (Google's image host), using your own browser.
- Chat images are read from the page in your own browser and saved to your Downloads folder. They are not sent anywhere else.

## What the extension does NOT do

- It does not collect, store or share personal information.
- It has no server of its own. No analytics, no ads, no tracking.
- It does not read your chat content, prompts or answers.
- It does not store your cookies, passwords or tokens.
- It does not download any URL other than Gemini Media images (`https://lh3.google.com/gg/...` or `https://lh3.googleusercontent.com/gg/...`).

## Permissions and why they are needed

| Permission | Reason |
|------------|--------|
| `downloads` | Save the selected images to your Downloads folder |
| `sidePanel` | Show the image selection UI in the Side Panel |
| `clipboardWrite` | Copy a full-size image to the clipboard when you hold it in the Side Panel |
| `scripting` | Load the page reader into a Gemini tab that was opened before the extension was installed or reloaded |
| `https://gemini.google.com/*` | Read the list of images on the Library page |
| `https://lh3.google.com/*` and `https://lh3.googleusercontent.com/*` | Download thumbnails and full-size images |

## Contact

If you have questions about privacy, contact the person who distributed the extension to you.
