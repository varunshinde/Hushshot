<p align="center"><img src="docs/images/icon-128.png" alt="Hushshot icon: an H made of two amber viewfinder brackets" width="96"></p>

# Hushshot

*Formerly LocalFullPageCapture.*

**🌐 Website: [hushshot.app](https://hushshot.app/)** · [Add to Chrome](https://chromewebstore.google.com/detail/hushshot/hhefohbdbmjblbchbpnpldebgklbgfle) · [Download zip](https://github.com/varunshinde/Hushshot/releases/latest/download/Hushshot.zip) · [Guide](https://hushshot.app/guide.html) · [Help](https://hushshot.app/help.html) · [Privacy policy](https://hushshot.app/privacy.html)

**Pixel-sharp full-page screenshots, screen recording, annotation and redaction, searchable PDFs and on-device OCR for Chrome, Edge and Brave. Nothing ever leaves your computer.**

Hushshot is a private, offline screenshot and screen-recording extension (Manifest V3). It captures entire web pages at up to 4× resolution, records a tab, a window or your whole screen with sound and your voice, exports lossless PNGs and PDFs you can search and select text in, and pulls the text out of everything, including images and charts. It makes no network requests at all: no analytics, no accounts, no cloud.

<p align="center">
  <img src="docs/images/result.png" alt="The Hushshot result page with Download, Copy image and Copy text buttons and a zoom slider" width="900">
</p>

## New in 0.12.0

- **Page address and date on images:** a strip above or below the picture shows where and when it was captured. In PDFs, the address is now a link.
- **Save it your way:** choose the folder for each file, or have every capture downloaded automatically.
- **Several at once:** tick captures and recordings in the list, then download or delete just those.
- **Large copies:** very large captures can now be copied, at a smaller size, and fit into Google Docs if you want.

Earlier versions are in the [changelog](CHANGELOG.md).

## Why Hushshot

| | |
|---|---|
| 🔍 **Pixel-sharp** | Re-renders the page at 2×, 3× or 4× instead of upscaling, so text stays crisp when you zoom in. No seams, no duplicated rows. |
| 🖼️ **Pages that scroll differently** | Finds the part that really scrolls: a panel in an app like Gmail or Notion, a frame (even from another website), a web component or the page itself. |
| 🧹 **Clean output** | Hides scrollbars, shows sticky headers once, waits for lazy images and can remove cookie banners and chat bubbles. |
| 📄 **Searchable PDFs** | Pages fit their content and breaks go around pictures and tables. An invisible text layer lets you search, select and copy text in any PDF viewer. |
| 🎥 **Record a tab, window or screen** | A tab in one click, with no screen picker, or any window or your whole screen. Sound and your voice, as sharp as your screen, with controls you can keep out of the video. Saved every second so a crash loses nothing. |
| ✏️ **Mark up and redact** | Arrows, boxes, text, numbered steps, callouts and stamps. Blur, pixelate or black out private details, and the hidden pixels and text are really removed from every download. |
| 🔤 **Text from anything** | Exact text from the page, plus offline OCR for images, canvas charts and video frames. |
| 🔎 **Find it again** | Search every capture by title, address or the words in it. The search runs on your computer and isn't saved. |
| 🔒 **Private by design** | Zero network requests, no remote code, minimal permissions. Everything is bundled, including the OCR model. |

## What it looks like

### Capture the whole page, cleanly

Left: the page as you see it, with a cookie banner and a chat bubble. Right: the full-page capture, with the sticky header shown once and the overlays removed.

<p align="center">
  <img src="docs/images/demo-page.png" alt="A web page in the browser with a cookie banner and chat bubble" width="520">
  &nbsp;
  <img src="docs/images/full-page.png" alt="The full-page capture of the same page, without the cookie banner or chat bubble" width="230">
</p>

### Real resolution, not upscaling

A 1:1 crop of a 2× capture. The chart is re-rendered at twice the pixel density, so lines and labels stay sharp.

<p align="center">
  <img src="docs/images/detail-2x.png" alt="Sharp 1:1 crop of a chart from a 2x capture" width="680">
</p>

### Crop with handles, even on very long pages

Click **Crop** and the whole capture fits on screen. Drag the edges or corners, or draw a new box; drag to the edge of the window and the page scrolls with you. Click **Done cropping**, and every download and copy uses just that area.

<p align="center">
  <img src="docs/images/crop.png" alt="Crop mode: an adjustable box with eight handles over a long capture" width="900">
</p>

### Copy text, even from images

Switch to **Select text** and drag a box. This chart is a `<canvas>`, so its labels aren't real text, but on-device OCR reads them and the 19 words are copied.

<p align="center">
  <img src="docs/images/select-text.png" alt="Dragging a selection box over a chart copies the text OCR found in it" width="900">
</p>

### Mark it up and hide what's private

Arrows, boxes, text, numbered steps, callouts, stamps, a pen and a highlighter, with undo for every change. Redact with blur, pixelate or a black box: the pixels underneath are replaced and the words under it are left out of PDFs and copied text. **Find private info** finds email addresses, phone and card numbers and API keys in the capture's text, on your computer.

<p align="center">
  <img src="docs/images/annotate.png" alt="The annotation editor with a box around the headline, an arrow and a pixelated byline" width="900">
</p>

### Record a tab, a window or your screen, with your voice

**Record this tab** records the tab's video and sound, plus your microphone if you like, without a screen-picker dialog. A small bar shows the time with **Pause**, **Stop** and **Discard**; **Pop out** moves it into an always-on-top window so it isn't in the video. **Window or screen** records any other window or your whole screen through Chrome's share dialog. Recordings are as sharp as your screen (2× on Retina, up to 1440p by default) and are saved every second.

<p align="center">
  <img src="docs/images/record.png" alt="A page being recorded, with the Hushshot bar showing the time, Pause, Stop, Discard and Pop out" width="720">
</p>

### Simple popup, simple settings

One big button for the full page; Visible, Area and Element next to it, and **Record this tab** and **Window or screen** below. Settings shows the everyday choices first, and every fine-tuning option lives under **Advanced**.

<p align="center">
  <img src="docs/images/popup.png" alt="The Hushshot popup with a Capture full page button, Visible, Area and Element buttons, Record this tab and Window or screen" width="300">
  &nbsp;
  <img src="docs/images/settings.png" alt="The Hushshot settings page with General, Shortcuts, Advanced and Backup sections" width="520">
</p>

### PDFs set up in one panel

Choose **PDF** in Download options to set the page size and margins, and whether to print the page address and date on each page. The orange lines show where pages end; drag one to end a page somewhere else.

<p align="center">
  <img src="docs/images/export-pdf.png" alt="Download options panel with PDF page size, margins and the page address and date option" width="900">
</p>

> The screenshots are generated automatically from a generic demo page in this repo (`test/fixtures/demo.html`) with `pnpm docs:screenshots`.

## Install

The easiest way is the [Chrome Web Store](https://chromewebstore.google.com/detail/hushshot/hhefohbdbmjblbchbpnpldebgklbgfle): click **Add to Chrome**, and updates arrive automatically. It works in **Google Chrome™, Microsoft Edge and Brave**; Edge may first ask you to allow extensions from other stores. Where this page says Chrome, the same applies in Edge and Brave. You can also load it yourself as an unpacked extension, from a ready-made zip or by building it.

### Option 1: download a release

1. Download [`Hushshot.zip`](https://github.com/varunshinde/Hushshot/releases/latest/download/Hushshot.zip) (always the latest version; every version is on the [Releases page](https://github.com/varunshinde/Hushshot/releases)) and unzip it.
2. Optional: check the download. Run `shasum -a 256` on the zip and compare the result with the SHA-256 in the release notes.
3. Open `chrome://extensions` (`edge://extensions` in Edge, `brave://extensions` in Brave) and turn on **Developer mode**.
4. Click **Load unpacked** and choose the unzipped folder.
5. Click the puzzle-piece icon in the toolbar and pin **Hushshot**.

Keep the unzipped folder where it is; Chrome loads the extension from it. To update, download the new release, replace the folder's contents and click the reload arrow on the extension's card.

### Option 2: build from source

**You need:** Google Chrome 120+, [Node.js](https://nodejs.org) 20+ and pnpm 10.

```bash
git clone https://github.com/varunshinde/Hushshot.git
```

```bash
cd Hushshot
```

```bash
npm install -g pnpm@10
```

```bash
pnpm install
```

```bash
pnpm build
```

Then, in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `dist/chrome-mv3` folder.
3. Click the puzzle-piece icon in the toolbar and pin **Hushshot**.

Chrome loads the extension from that folder, so keep it where it is. After pulling updates, run `pnpm build` again and click the reload arrow on Hushshot's card in `chrome://extensions`. Your settings and saved captures are kept.

## How to use it

The **[step-by-step guide](https://hushshot.app/guide.html)** covers everything with pictures; [Help](https://hushshot.app/help.html) has fixes for common problems. The short version:

1. Open any web page and click the Hushshot icon, or press a shortcut.
2. Click **Capture full page**, or pick Visible, Area or Element. The page glides down to load everything and is captured on the way back up, while the toolbar icon shows the progress.
3. The result page opens. Download, copy the image or its text, crop, zoom in, or click **Annotate** to mark it up and hide private details.

| Mode | Shortcut (Mac: Option+Shift) | What it captures |
|---|---|---|
| **Full page** | Alt+Shift+F | The entire scrollable page |
| **Visible** | Alt+Shift+S | What's on screen right now |
| **Area** | Alt+Shift+R | A rectangle you drag. Drag to the edge of the window to keep scrolling |
| **Element** | Alt+Shift+E | One part of the page. Click it, and use ↑/↓ to pick the parent or child |

Press **Esc** to cancel at any time. To change the shortcuts, go to `chrome://extensions/shortcuts`. Prefer one click? Set **Clicking the toolbar icon** to *Captures the full page right away* in Settings.

**Sharp mode** re-draws the page at 2×–4× so text stays crisp. It uses Chrome's *debugger* permission, which is why Chrome's install dialog warns that the extension can "read and change all your data on all websites": the debugger is only attached to the tab you're capturing, only during the capture. While it captures, Chrome shows a bar saying the extension is debugging the tab; it closes when the capture ends. Turn Sharp mode off in Settings to use your screen's resolution instead.

**Language:** Hushshot is in English, 简体中文, हिन्दी, Español, العربية, Français, বাংলা, Português (Brasil), Русский and Bahasa Indonesia. It follows Chrome's language; to use another one, pick it in Settings → General → **Language**. (It follows Chrome's own language setting, not your location, so a VPN changes nothing.)

**Pages that scroll in a panel or a frame** (Gmail, Notion, embedded documents and similar) are detected automatically and captured in full. If the wrong part scrolls, or you want everything inside a small frame on a longer page, use **Pick scroll area…** in the popup and click it.

<p align="center">
  <img src="docs/images/guide/scroll-area.png" alt="Pick scroll area: the frame that scrolls is highlighted inside an app page" width="720">
</p>

**On the result page:** pinch on a trackpad or use the zoom slider, **Fit page** to see everything, **Fit width** to read. Keyboard: ⌘S download, ⌘C copy image, ⌘⇧C copy all text, C crop, T select text. The full list is under Settings → Shortcuts.

### Recording a tab

Click **Record this tab** in the menu. After a 3-2-1 countdown on the toolbar icon, Hushshot records the tab's video and sound; turn on **Mic** to add your voice (Chrome asks once). A small bar on the page shows the time with **Pause**, **Stop** and **Discard**; drag it anywhere, or click **Pop out** to move it into an always-on-top window so it isn't in the video. The toolbar menu has the same controls. When you stop, the recording opens with a player and **Download MP4**, which plays in QuickTime, Windows, VLC, on phones and in video editors. (Settings → Recording → **File format** switches to WebM; a WebM recording can still be downloaded as MP4, converted on your computer.)

- The tab keeps playing sound while it records, and only that tab is recorded, without a screen-picker dialog. It's recorded at the screen's real sharpness (2× on Retina), up to 1440p by default.
- Recordings are saved every second to the extension's private storage, so a crash or a closed browser keeps everything up to that moment.
- Recording stops by itself when the tab closes, or after 60 minutes (change it in Settings → Recording, with the countdown, the largest size and the default for sound).

### Recording a window or your screen

Click **Window or screen** in the menu. A small recorder window opens; click **Choose what to record** and pick a window or a screen in Chrome's share dialog. After the countdown, the recorder window shows the time with **Pause**, **Stop** and **Discard**. You can also stop from the toolbar menu or Chrome's **Stop sharing** bar.

- Turn on **Sound** to include the window's or screen's sound where Chrome offers it, and **Microphone** for your voice.
- The recorder window isn't in a window recording. In a full-screen recording it is; minimize it and the recording keeps going.
- Closing the recorder window keeps everything recorded so far. Only one recording runs at a time.

### Export options

- **Page address and date:** on PNG, JPEG and WebP images, a strip above or below the picture; in PDFs, a line at the bottom of each page with a link. Off until you turn it on.
- **Where files go:** a folder in Downloads, or turn on **Ask where to save each file**. With **Download every capture automatically**, the file is saved without opening the result page. Tick several items in **See all** to download them together.
- **PNG:** lossless, with the correct DPI saved in the file. Long pages split into parts at points that don't cut through text or images, and you can drag the orange break lines yourself.
- **PDF:** searchable pages, all the same width. **Fit content** makes each page as tall as what's on it. A4, Letter and Legal are for printing: blank areas between sections stretch or shrink a little to fill each page. Or choose one long page. Breaks go around pictures, code, table rows and headings where they fit on a page, and you can drag them: they snap to a clear spot, or hold **Alt** to place one exactly. Optionally print the page address, capture date and page number at the bottom of each page. A **print-style PDF** (real vector text from the open tab) is in the ⋯ menu.
- **JPEG / WebP:** only if you choose them, for smaller files.
- **Text:** copy all text, export `.txt` or `.md` (headings and lists kept), or select an area to copy.

## Privacy

- **No network requests, ever.** The OCR engine, WebAssembly and language model are bundled. The build fails if any remote URL is left in the code.
- **No remote code.** No `eval` and no downloaded scripts. The Content Security Policy is `script-src 'self' 'wasm-unsafe-eval'`.
- **Minimal permissions.** No host permissions: Hushshot only touches a tab when you click its icon or press a shortcut. Sharp mode needs Chrome's *debugger* permission, which brings a broad-sounding install warning; it's only used on the tab you capture. Every permission is explained in [PERMISSIONS.md](PERMISSIONS.md).
- **Checked by tests.** The end-to-end tests record every request from every part of the extension and fail on anything that isn't a bundled file.
- Captures and recordings are stored only in the extension's local storage in your Chrome profile, until you delete them. **See all** in the menu lists and searches every one of them, and can delete the old ones or all of them. What you search for isn't saved. The [privacy policy](https://hushshot.app/privacy.html) says exactly what is kept.

## Development

```bash
pnpm test
```

```bash
pnpm typecheck
```

```bash
pnpm test:e2e
```

```bash
pnpm docs:screenshots
```

- `pnpm test` runs the unit tests (Vitest).
- `pnpm test:e2e` builds a test variant (`dist/chrome-mv3-e2e`) and runs Playwright against your installed **Google Chrome** with the extension loaded. That variant adds `<all_urls>`, because automation can't click the toolbar icon to grant access to a tab. Don't load it for everyday use.
- `pnpm test:prod` loads the real production build (`dist/chrome-mv3`) and checks what Chrome actually grants it, such as Sharp mode's `debugger` permission.
- The E2E tests run Chrome headful with its window placed off-screen. Set `E2E_HEADLESS=1` to run headless where your setup allows it.
- `pnpm docs:screenshots` regenerates the README images in `docs/images`.
- `pnpm zip` builds the production extension (including the step that strips remote URLs) and zips it to `dist/Hushshot-v<version>.zip`, ready to attach to a GitHub release.

<details>
<summary><b>Project layout</b></summary>

```
src/
  background/     service worker: shortcuts, capture orchestration, CDP engine, scroll engine
  content/        injected on demand: page prep, pickers, scroll-area and frame detection, DOM text
  offscreen/      hidden page: seam alignment, thumbnails, Tesseract OCR in a Web Worker
  pages/          popup, preview, recording, library, options (Preact)
  lib/
    capture/      tile planning, protected-page checks
    image/        PNG encoder, smart split, PDF page breaks, tile composition, renderer
    ocr/          image preprocessing, Tesseract config
    pdf/          PDF builder with an invisible text layer and a glyphless font
    text/         word merging, plain text / Markdown, selection
    export/       export pipeline, filename templates, export Web Worker
    storage/      IndexedDB (captures and image tiles)
  entrypoints/    thin WXT entry files
test/
  unit/           Vitest
  e2e/            Playwright (real Chrome with the unpacked extension)
  fixtures/       local test pages, served from 127.0.0.1
```

</details>

<details>
<summary><b>How it works</b></summary>

- **Capture:** the page is captured as screen-sized PNG tiles, either re-rendered at a higher device scale factor through the Chrome DevTools Protocol, or with `captureVisibleTab` at your screen's pixel ratio. When the content scrolls in a panel, a web component or a frame, the capture script runs there and its tiles are placed from that area's position in the tab; frames from other websites are reached over the same debugger connection, so no extra permission is needed. Tile positions come from exact scroll offsets, and overlaps are refined by matching pixel rows. The full image is never built in one canvas: each export draws only the rows it needs straight from the stored tiles, so output pixels are identical to the capture and pages can be taller than Chrome's canvas limit.
- **Smart split:** cut points avoid text lines and images (measured from the page during capture), falling back to the plainest band of rows near the target height.
- **Text:** words from the page itself, with exact positions, come first. Tesseract OCR runs on images, canvas, video, SVG and cross-origin frames, or on the whole capture if the page has no text. OCR words that overlap page text are dropped.
- **PDF text layer:** each word is drawn invisibly in a tiny embedded font and scaled to the word's box, so text is selectable and searchable in any viewer and lines up with the image.

</details>

<details>
<summary><b>Translations</b></summary>

- English is the source: `src/i18n/en/core.ts` (the service worker and the scripts injected into pages) and `src/i18n/en/ui.ts` (the extension's pages). Each other language has `src/i18n/locales/<code>/core.json` and `ui.json` with the same keys.
- A message is plain text with `{placeholders}`, or an object of plural forms (`one`, `few`, `many`, `other`…, as `Intl.PluralRules` names them) chosen by `{count}`.
- `pnpm test` checks every language: no missing or extra keys, the same placeholders as English, every plural form the language needs, and nothing left in English by mistake (words that really are the same are listed in `src/i18n/locales/same-as-english.json`).
- `scripts/manifest-locales.ts` writes Chrome's `_locales` (the name and description on the Extensions page) at build time.
- `LANGSHOTS=1 pnpm exec playwright test i18n` screenshots every screen in every language and lists any text that's cut off.
- Store images per language: `DOCS=1 DOCS_LANG=<code> pnpm exec playwright test docs`, then `STORE=1 STORE_LANG=<code> pnpm exec playwright test store`. The captions are in `store/listings/captions.json`.

</details>

<details>
<summary><b>Adding OCR languages</b></summary>

Only bundled languages are offered; nothing is downloaded at runtime. To add one:

1. Get `<lang>.traineddata.gz` (LSTM `best_int`, for example from the `@tesseract.js-data/<lang>` npm package). Add an entry to the `build:publicAssets` hook in `wxt.config.ts` that copies it to `ocr/lang/<lang>.traineddata.gz`.
2. Add the code to `BUNDLED_OCR_LANGUAGES` in `src/lib/settings.ts`.
3. Rebuild. The language appears in Settings → Advanced → Text recognition.

</details>

## Known limitations

- **Recording:** videos are saved as MP4 (H.264 and AAC) on Chrome 126 or newer, otherwise WebM. Converting a WebM to MP4 re-encodes it on your computer, which takes a while for long recordings. Window and screen recording use Chrome's share dialog each time, and a window's own sound is recorded only where Chrome and the system offer it. The floating bar is part of the page, so it appears in the video until you pop it out; if the recorded tab moves to a new page, use the toolbar menu to stop.
- **Resolution:** the Quality setting needs Sharp mode. With Sharp mode off, captures use your screen's pixel ratio.
- **DevTools device emulation** is reset by a Sharp-mode capture if it was turned on. Chrome drops those settings when the capture finishes, so they can't be put back.
- **Sticky and fixed elements** are detected heuristically. Elements that a script makes sticky only while you scroll may still repeat.
- **Animated GIFs** keep playing during capture. CSS animations, transitions and videos are paused.
- **Frames (iframes):** when a page's content scrolls inside a frame, the frame's content is captured in full. Frames from another website need Sharp mode (and Chrome 125 or newer), and are captured at your screen's own resolution. A frame embedded in a page that scrolls itself is captured as it looks on the page; use **Pick scroll area…** to capture all of one. Text in embedded frames from other websites comes only from OCR.
- **Pages that move their content with scripts** instead of scrolling (some slide-style sites) are captured as they look on screen.
- **The colour-scheme override** works only in Sharp mode.
- **PDF viewers:** text search and selection are tested automatically in pdf.js (Firefox), Poppler and macOS Preview. Chrome's built-in viewer and Adobe Reader aren't tested automatically. Emoji appear as � in the PDF text layer.
- **Print-style PDF** prints the live tab, so the original tab must still be open.
- **Width** is limited to 16,384 pixels; wider captures are narrowed with a warning.
- **Copy image** copies captures over 16,384 px on a side, or 120 million pixels, at a smaller size and says so. Download them for full size.
- **Languages:** the page address and date printed at the bottom of PDF pages stay in English, because the built-in PDF font has only Latin letters. Text recognition (OCR) reads English text only, so search finds words inside pictures only in English, and only after Hushshot has read them.

## Licence

Hushshot is open source under the [MIT licence](LICENSE).

Google Chrome and Chrome Web Store are trademarks of Google LLC. Microsoft Edge is a trademark of the Microsoft group of companies. Brave and the Brave logo are trademarks of Brave Software, Inc. Their names and logos (in `docs/images/browsers/`) are used only to show which browsers Hushshot works in, and the MIT licence doesn't cover them. Hushshot is an independent project and isn't affiliated with, sponsored by or endorsed by any of these companies.

## What's next

Hushshot is actively developed. Everything described here stays free; an optional Pro upgrade with extra tools is planned. New versions are listed in [CHANGELOG.md](CHANGELOG.md) and on the [Releases page](https://github.com/varunshinde/Hushshot/releases).
