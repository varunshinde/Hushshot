# Changelog

## 0.12.0 (2026-12-26): Save it your way

- **Page address and date on images:** add a strip above or below PNG, JPEG and WebP images, and copied ones, showing where and when you captured the page. Choose how the date looks. The saved capture isn't changed. In PDFs, the address at the bottom of each page can now be clicked.
- **Choose where each file goes:** turn on **Ask where to save each file** to pick the folder and name every time.
- **Several at once:** tick captures and recordings in **See all**, then download or delete just those. It works on search results too.
- **Automatic downloads:** Hushshot can save every capture as a file without opening the result page. The capture stays in your list, where you can still search and edit it.
- **Copying very large captures:** they're now copied at a smaller size instead of being refused, and Hushshot tells you when. **Shrink large copies for Google Docs** keeps copies small enough to paste there.
- **Fixed:** a file is only reported as saved once Chrome has really saved it.

The new options are in Settings → General → **Saving**, and are off until you turn them on.

## 0.11.0 (2026-12-22): Find anything you've saved

- **Search your captures and recordings:** type a few words in **See all** and find captures by their title, address or the words in them, in any language. Recordings are found by title and address. Capitals and accents don't matter.
- **See where it is:** open a result and every match is highlighted, with buttons for the next and previous one. The highlights are never part of a download.
- **Free up space:** see how much space everything takes, sort by largest, and delete what's older than 30 days, 90 days or a year. Hushshot says how many items will go and asks first.
- **Private like the rest:** searching happens on your computer, what you search for isn't saved, and text you've hidden or cropped out is never found.
- **Fixed:** long text without spaces, such as an email address or Chinese text, that wraps over several lines is now tracked line by line. Before, only its first line was. **Find private info** now covers all of it, and hiding any line removes that line from copied text and PDFs. This applies to new captures; for older ones, check redactions over such text or capture the page again.

## 0.10.0 (2026-12-21): Small improvements

- **Feedback** options in Settings, including a quick way to get help.
- **Security updates** for the packages Hushshot is built with.
- Small improvements.

## 0.9.0 (2026-12-20): PDF pages that fit, and a list of everything you've saved

- **PDF pages fit their content.** The new page size **Fit content**, now the default, makes each page as tall as what's on it, so there's no empty space at the bottom. A4, US Letter, Legal and one long page are still there.
- **Smarter page breaks:** pictures, diagrams, code, table rows, product cards and headings stay together where they fit on a page. On A4, Letter and Legal, blank areas between sections stretch or shrink a little to fill each page.
- **Adjust pages by hand:** drag an orange line and it snaps to a clear spot; hold **Alt** to place it exactly. The line turns red if it cuts through something. The pages above stay as they are, the ones below are planned again, and every move can be undone. PDF page breaks are now separate from the breaks of long images.
- **All your captures and recordings in one list:** open it with **See all** in the menu, or from Settings → Backup & reset. Delete any of them, or all of them at once.
- **Nothing left behind:** a capture that's cancelled or fails no longer leaves pieces of pictures in the browser's storage, pieces left by earlier versions are deleted, and deleting a capture also deletes its print-style PDF.
- **A short privacy note**, shown once, says what Hushshot saves and where, with a link to the privacy policy. It's in all 10 languages.
- If your PDF page size was A4, it's now Fit content, because A4 was the old default. You can choose A4 again in Settings or in Download options; other sizes are kept.

## 0.8.0 (2026-12-18): Frames and smoother scrolling

- **Pages that scroll inside a frame** are now captured in full, including frames from other websites (with Sharp mode) and frames inside frames. To capture a frame embedded in a longer page, use **Pick scroll area…** and click it.
- **More kinds of scrolling are recognised:** scroll areas inside web components, pages whose body scrolls instead of the window, and app pages that scroll a few pixels themselves around one big scroll area. Pages that snap from section to section no longer lose rows.
- **Smoother full-page captures:** the page now glides down once at a steady pace to load everything, and the picture is taken on the way back up. Before, it raced to the bottom, jumped back to the top and went down a second time.
- **Fixed:** pages zoomed in or out in Chrome (Ctrl/⌘ and + or −) were laid out again during a Sharp mode capture, and the picture could be cut off on the right with blank gaps. They are now captured as you see them, in full.
- **Fixed:** the download options said to drag the *blue* lines to move page breaks; the lines are orange.
- **New guide:** [how to use Hushshot](https://hushshot.app/guide.html), step by step with pictures.

## 0.7.0 (2026-12-16): Hushshot in your language

- **10 languages:** English, Chinese (Simplified), Hindi, Spanish, Arabic, French, Bengali, Portuguese (Brazil), Russian and Indonesian. Every screen, message and menu is translated, along with the name and description Chrome shows on the Extensions page.
- **Follows Chrome's language** automatically. To use another one, pick it in **Settings → General → Language**; the change applies at once.
- **Arabic reads right to left:** every screen is mirrored, and sizes, dates and web addresses keep their own reading order.
- Numbers use 0–9 in every language, as Chrome does.
- The Chrome Web Store description and screenshots come in all 10 languages.
- Still English for now: the line printed at the bottom of PDF pages (the PDF font has only Latin letters), and text recognition (OCR), which reads English text.

## 0.6.0 (2026-12-11): MP4 recordings

- **Recordings are MP4** (H.264 video and AAC sound), so they play in QuickTime, Windows, VLC, on phones and in video editors. MP4 is now free for everyone. Settings → Recording → **File format** switches back to WebM if you prefer.
- **Download MP4 for WebM recordings:** recordings saved as WebM (all recordings before this version) get a **Download MP4** button. Hushshot converts the video on your computer with Chrome's own encoders, shows how far along it is, can be cancelled, and keeps the MP4 so the next download is instant. Nothing is uploaded.

## 0.5.1 (2026-12-11): Window and screen recording fix

- **Fixed:** Chrome's share dialog had no room in the small recorder window, so the list of windows and screens was hidden and **Share** stayed greyed out. The recorder window now grows to fit the dialog when you click **Choose what to record**, and shrinks back once you've picked.
- The share dialog opens on **Window** (a tab has its own **Record this tab** button).
- On a Mac, the recorder window says where to allow Chrome to record the screen if the list of windows is empty.
- The recording page shows the video's own size.

## 0.5.0 (2026-12-05): Record a window or the screen

- **Window or screen** in the menu opens a small recorder window. Click **Choose what to record** and Chrome asks which window or screen to share; then a timer, **Pause**, **Stop** and **Discard** (asks for a second click) are in that window. You can also stop from the toolbar icon or Chrome's "Stop sharing" bar.
- Sound from the window or screen (where Chrome offers it) and your microphone can be recorded too. The recorder window is left out of window recordings; for the whole screen, minimize it and the recording keeps going.
- Closing the recorder window mid-recording keeps what was saved, the same as a crash. One recording runs at a time, whichever kind.
- The recording page says what was recorded (tab, window or screen) and which sound is in it.
- No new permissions: Chrome's own share dialog asks each time.

## 0.4.1 (2026-12-05): New look

- **New icon:** an amber "H" made of two viewfinder brackets, the name and "capture" in one mark. It stands out from the many blue screenshot tools in the toolbar, with hand-tuned 16 px and 32 px versions so it stays crisp. The extension and the website use the same amber: main buttons, highlights, switches, the selection box on pages and the selected-text highlight. Text in amber uses a deeper amber-brown so it stays easy to read.

## 0.4.0 (2026-12-05): Record a tab

- **Record this tab** from the menu: the tab's video and sound, with no screen-picker dialog. Turn on **Mic** to add your voice. You still hear the tab while it records.
- **Countdown** 3-2-1 and a running **timer on the toolbar icon**, so neither appears in the recording. **Pause**, **Resume**, **Stop** and **Discard** in the menu; a keyboard shortcut can start and stop recording (set it at `chrome://extensions/shortcuts`).
- **Floating controls** on the recorded page: timer, Pause/Resume, Stop, Discard (asks for a second click) and **Pop out**, which moves them into a small always-on-top window so they're not in the video. Drag the bar anywhere; it remembers where. Only real clicks count, so a page can't stop or discard your recording.
- **Sharp video:** the tab is recorded at its real pixel size (on a Retina screen, twice its on-screen size), up to the chosen limit, with the encoder set to keep text crisp and the bitrate scaled to the size.
- **Crash-safe:** the video is saved to the extension's private storage every second. If Chrome closes or crashes, the recording is kept up to that moment and marked as recovered.
- **Recording page** with a player that shows the right length and seeks properly, **Download WebM** and **Delete**. Recordings stop automatically when the tab closes or after a time limit (60 minutes by default).
- Settings → **Recording**: tab sound, microphone, countdown, largest size (720p, 1080p, 1440p; 1440p by default) and the time limit.
- New permission: `tabCapture`, used only for the tab you choose to record. Nothing is uploaded.

## 0.3.0 (2026-11-15): Annotate and redact

### Annotation editor
- **Annotate** on the result page: arrow, line, rectangle, ellipse, pen, highlighter, text, numbered steps, callouts and stamps. Choose the colour, width, size and opacity; select, move, resize and delete.
- **Undo and redo** for every change (⌘Z, ⌘⇧Z), one step per drag or typed text.
- Annotations are saved with the capture and stay editable. They're drawn into every download and copy at the capture's full 2×–4× resolution.

### Hide private details
- **Redaction** with blur, pixelate or a black box. It's destructive at export: the hidden pixels are replaced in every download and copy, and words under a redaction are left out of PDF text, copied text and text files.
- **Find private info**: finds email addresses, phone numbers, card numbers (Luhn-checked) and API keys or tokens in the capture's text, on your computer, and redacts the ones you choose.
- **Spotlight**: dims everything outside the boxes you draw.

### Also
- Hushshot is now on the [Chrome Web Store](https://chromewebstore.google.com/detail/hushshot/hhefohbdbmjblbchbpnpldebgklbgfle).
- "Print-style PDF" is turned off for captures with annotations or redactions, because it prints the live page and would show what you hid.

## 0.2.1 (2026-11-08): New name, Hushshot

- **LocalFullPageCapture is now Hushshot.** Same extension, same privacy: still no network requests, no account and no analytics. The name now appears in Chrome, the popup, settings, page titles and the PDF "Producer"/"Creator" fields.
- Your captures and settings are kept. New installs save to a **Hushshot** folder in Downloads. If you have changed any setting before, your current folder stays as it was; you can change it in Settings.
- The GitHub repository and website moved to new addresses with the Hushshot name. Old GitHub links redirect; the old website address does not.

## 0.2.0 (2026-11-02): Simpler everywhere

### New look
- **Icon** for the toolbar and the extension page (it used to be a grey letter).
- **Popup:** one big **Capture full page** button with the expected size, and Visible, Area and Element next to it. Quality is one small menu; the "Engine" choice moved to Advanced. Recent captures show as thumbnails. A one-time tips card explains the shortcuts, and before the first capture a short note explains Sharp mode and Chrome's "debugging" bar.
- **One-click mode** (optional): clicking the toolbar icon captures the full page right away.
- **Progress on the toolbar icon** during a capture (…, 10%, 20%, …), and a red "!" if it fails.
- **Result page:** a top bar with **Download** (remembers your format; ▾ for PNG, PDF, JPEG, WebP), **Copy image** and **Copy text**, and a ⋯ menu for text files, reading text in images, print-style PDF, the original page and delete. Format options open in a side panel only when you ask.
- **Settings:** **General** (the everyday choices), **Shortcuts**, **Advanced** (every other option, grouped, with its own reset) and **Backup & reset**. Plain names throughout: Sharp mode, Compatibility mode, Area, parts, page breaks, Read text in images.
- Friendlier error page with what to do next.

### Crop and zoom
- **Crop** shows the whole capture with an adjustable box: eight handles, drag inside to move, or draw a new box. Dragging near the window edge scrolls, so long pages can be cropped. **Done cropping** applies it (Enter), Cancel discards it (Esc). After cropping, only the cropped area is shown, and **Edit** or **Remove** are one click away.
- **Zoom:** Fit page, Fit width, a zoom slider (5%–800%), +/− buttons, actual pixels, keyboard (+, −, 0, F, 1, ⌘+/⌘−) and **trackpad pinch**, which zooms around the pointer.

### PDF
- New option: **Add page address and date**: the page's address, capture date and "Page n of N" at the bottom of every page, in a band that never overlaps the screenshot.

### Defaults
- Cookie banners and chat bubbles are now hidden by default (only in the screenshot; the page isn't changed). Settings you saved earlier are kept.

### Fixed
- **Sharp mode never turned on.** It relied on Chrome's `debugger` permission being optional and requested on first use, but Chrome doesn't allow `debugger` as an optional permission: it was dropped at install and every "Allow Sharp mode" request failed silently. Captures fell back to your screen's resolution, so on Retina screens they were still 2×, but 3× and 4× had no effect. `debugger` is now requested at install, so Sharp mode works out of the box; Chrome's install dialog shows a broad warning for it (see PERMISSIONS.md). Settings → General has a simple Sharp mode switch instead of a permission button. The v0.2.0 download was replaced with this fix on 2 November 2026; if you installed it earlier, download it again and reload the extension.
- A unit test now rejects any permission Chrome won't accept as optional, and `pnpm test:prod` loads the real production build to check Sharp mode's permission is granted.

### Tests
- 49 unit tests, 32 end-to-end tests and 3 production-build checks, including crop with handles, auto-scroll on a 25,000 px page, pixel-exact crop export, zoom around the pinch point, the format menu, one-click mode, the progress badge and the PDF footer.

## 0.1.3 (2026-11-01)

- **Fixed: PDF pages with a different width.** With Orientation "Auto", each page chose portrait or landscape from its own slice, so the short last page of a long capture flipped to landscape and was drawn at a different width. All pages now share one layout (paper, orientation, scale) taken from the whole capture.
- **Fixed: uneven empty space at the bottom of PDF pages.** Page breaks used to land anywhere in the bottom 15% of a page. PDF pages are now filled to the bottom: the break goes in the nearest gap between text lines above the page edge, so at most about one line is left empty. A figure is moved whole to the next page only if that leaves at most 10% of the page empty; otherwise the break goes through the figure at the page edge. Where no clean gap exists (dense multi-column text), the break crosses the fewest lines.
- **Fixed: PDF pages could overflow.** Split lines dragged in the preview (for example for PNG parts) were reused for PDF pages even when a part was taller than a paper page, so the image ran off the page. Your split lines are kept, and extra breaks are added wherever a part wouldn't fit.
- Tests: a mixed-content pagination page (text sizes, figures from 90 to 1500 px, two columns, code, a table) checked on A4 and Letter with different margins for page size, image width, overflow, cut text lines and bottom gaps.

## 0.1.2 (2026-11-01)

- **Fixed: a click in the popup sometimes did nothing, so you had to click twice.** When Chrome had put the extension's background worker to sleep (after ~30 s idle), the popup sent "start capture" and closed before the worker woke, so Chrome dropped the message. The popup now waits for the background to accept the request before closing, and shows an error instead of closing silently if it can't.
- **Fixed: the first capture could be lost at the permission prompt.** Chrome's "debugger" permission dialog can close the popup mid-click. The background now holds that capture (surviving a worker restart) and starts it once you choose Allow or Deny.
- Capture buttons stay disabled until the popup knows which tab it's on, instead of silently ignoring early clicks.
- Tests: new end-to-end tests drive the real toolbar popup with a sleeping service worker. The privacy monitor now pauses new workers until it's watching them, so requests made at worker start-up are recorded too (Chrome 156 starts workers faster than the monitor could attach).
- `pnpm zip` now runs the full production build, including the remote-URL strip step, before zipping. WXT's own zip command skipped that step.
- README: install from a GitHub release zip, with an optional checksum check.

## 0.1.1 (2026-11-01)

- Renamed the extension to **LocalFullPageCapture** to match the GitHub repository. This covers the name in Chrome, page titles, the popup and settings, the PDF "Producer"/"Creator" fields and the default download folder (`Downloads/LocalFullPageCapture`). If you saved settings before, your chosen download folder is kept.
- Internal identifiers (the IndexedDB database, message channel and injected script names) are unchanged, so existing captures and settings carry over.
- README rewritten with screenshots generated from a generic demo page (`pnpm docs:screenshots`).

## 0.1.0 — Phase 1 (2026-11-01)

First working version: screenshots, full-page capture, PNG/PDF export and OCR.

### Capture
- Four modes, each with a shortcut and a popup button: visible area (Alt+Shift+S), full page (Alt+Shift+F), region (Alt+Shift+R, auto-scrolls while dragging near an edge), element (Alt+Shift+E, with ↑/↓ to pick parent/child). Esc cancels any mode or a running capture.
- Engine A (CDP): re-renders the page at 1x/2x/3x/4x via the optional `debugger` permission and captures PNG tiles. The default "scroll tiles" strategy keeps fixed footers at the bottom; "beyond-viewport" tiling is available in Settings. The page's viewport size is preserved, and the override is always cleared and the debugger detached, including on cancel.
- Engine B (scroll-and-stitch): `captureVisibleTab` at native DPR, throttled to Chrome's quota with backoff. Overlaps are aligned by pixel-row matching.
- Page preparation (fully reverted afterwards): hidden scrollbars, paused animations/transitions/videos, hidden caret, eager lazy images with a scroll prepass and waits for images, fonts and network quiet; sticky headers shown once, hidden, or left as-is; fixed widgets shown on the first or last row only; optional cookie-banner and chat-widget hiding with editable selectors; cap for infinite-scroll pages, with a warning.
- Inner scroll containers are detected automatically (Gmail/Notion-style layouts), with "Choose scroll area" to override. Horizontal overflow can be captured with the full-width option.
- Friendly error for chrome://, Web Store and other protected pages.

### Output
- Master image kept as lossless PNG tiles in IndexedDB; never materialised, so captures can exceed canvas limits.
- Smart split: cuts avoid text lines and images using DOM layout data, falling back to the blankest row band (±15% of the target). Overlap 0/40/80 px. Split lines can be dragged in the preview.
- PNG export: hand-written encoder, 8-bit RGB (RGBA only when there is transparency), with a `pHYs` chunk at 96 × scale DPI. Multiple parts as separate files or a ZIP. JPEG/WebP only when chosen.
- PDF export: lossless Flate images (JPEG only with "Smaller file"), fit-to-width A4/Letter/Legal or continuous pages, margins, orientation, metadata (title, source URL, date, producer "LocalFullPageCapture"). An invisible word-by-word text layer (glyphless font + ToUnicode) makes text searchable and selectable. Vector PDF via `Page.printToPDF`.
- Filenames like `page-title_2026-11-01_1432_part-01-of-04.png`, from a template.

### Text and OCR
- DOM text layer: every visible word with its box, mapped through scroll, scale, sticky handling and stitching. Clipped and hidden text are excluded; same-origin iframes are included.
- Tesseract.js 7 OCR (LSTM, `eng` best_int) fully bundled, run in a Worker inside the offscreen document, for images, canvas, video, path-only SVG, cross-origin frames and CSS background images (or the whole image when a page has no DOM text). Preprocessing: upscale to ≥300 DPI, grayscale, polarity-independent background normalisation (handles dark mode and mixed panels), optional adaptive threshold, and per-region page segmentation mode.
- Copy all text, rectangle text selection in the preview, and .txt/.md export (headings and list items from the DOM).

### UI
- Popup with mode buttons, quality/engine, predicted output size, high-resolution engine prompt and recent captures.
- Preview page: fit/100%/200% pixel-exact zoom, pan, crop, text selection, draggable splits, size estimates, warnings, OCR status, and the export panel.
- Options page with every setting, plus JSON export/import. Light/dark theme.

### Tests
- 28 unit tests (Vitest) and 21 end-to-end tests (Playwright, real Chrome with the unpacked extension). See README for the summary.
