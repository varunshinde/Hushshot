import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { decode, expect, test, type Img } from './harness';
import { label, msg } from './lang';

/**
 * Writes the README screenshots to ./docs/images from the generic demo page (run with DOCS=1).
 * With DOCS_LANG=<code> it shows Hushshot in that language and writes to ./.output/store-shots/<code>,
 * for the Chrome Web Store images in that language.
 */
const LANG = process.env.DOCS_LANG ?? 'en';
const OUT = process.env.DOCS_LANG
  ? resolve(import.meta.dirname, '../../.output/store-shots', LANG)
  : resolve(import.meta.dirname, '../../docs/images');
test.skip(!process.env.DOCS, 'set DOCS=1 to write README screenshots');
test.setTimeout(240_000);

const encode = (img: Img) => PNG.sync.write(Object.assign(new PNG({ width: img.width, height: img.height }), { data: img.data }));

/** Box-filter downscale by an integer factor. */
function shrink(img: Img, f: number): Img {
  const width = Math.floor(img.width / f), height = Math.floor(img.height / f);
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) sum += img.data[((y * f + dy) * img.width + x * f + dx) * 4 + c];
        data[(y * width + x) * 4 + c] = Math.round(sum / (f * f));
      }
  return { width, height, data };
}

function crop(img: Img, x: number, y: number, width: number, height: number): Img {
  const data = Buffer.alloc(width * height * 4);
  for (let r = 0; r < height; r++) img.data.copy(data, r * width * 4, ((y + r) * img.width + x) * 4, ((y + r) * img.width + x + width) * 4);
  return { width, height, data };
}

type W = { text: string; x: number; y: number; w: number; h: number; source: string };

test('write README screenshots', async ({ ext }) => {
  // docs/images also holds files this test doesn't make (icons, browser logos), so it is only overwritten.
  if (process.env.DOCS_LANG) rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const save = (name: string, data: Buffer) => writeFileSync(join(OUT, name), data);
  await ext.sw.evaluate((language) => (globalThis as any).__lcTest.saveSettings({ language }), LANG);

  // The page as you'd see it in the browser: cookie banner and chat bubble included.
  const demo = await ext.open('demo.html');
  await demo.page.setViewportSize({ width: 1280, height: 800 });
  await demo.page.waitForTimeout(500);
  save('demo-page.png', await demo.page.screenshot());

  const settings = { quality: 2, ocrMode: 'auto', hideCookieBanners: true, hideChatWidgets: true };
  const cap = await ext.capture(demo.tabId, { mode: 'full', settings });
  expect(cap.ok, cap.error).toBe(true);
  const rec = await ext.record(cap.id!, true);
  const words: W[] = rec.words;

  // The whole capture, shrunk 4x for the README, plus a 1:1 crop of the chart at 2x.
  const full = decode((await ext.exportPng(cap.id!, { maxSegmentHeight: 30000 })).files[0].png);
  save('full-page.png', encode(shrink(full, 4)));
  // The chart's box in image pixels (document CSS px × capture scale).
  const r = await demo.page.locator('#profile').evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height };
  });
  const s = rec.scale as number;
  const chart = { x0: r.x * s, y0: r.y * s, x1: (r.x + r.w) * s, y1: (r.y + r.h) * s };
  const ocr = words.filter((w) => w.source === 'ocr' && w.x >= chart.x0 - 4 && w.y >= chart.y0 - 4 && w.x + w.w <= chart.x1 + 4 && w.y + w.h <= chart.y1 + 4);
  expect(ocr.map((w) => w.text)).toContain('Elevation');
  const cx = Math.round(chart.x0) - 24, cy = Math.round(chart.y0) - 24;
  save('detail-2x.png', encode(crop(full, cx, cy, Math.round(chart.x1 - chart.x0) + 48, Math.round(chart.y1 - chart.y0) + 48)));

  // The README shows the popup after the one-time tips are dismissed.
  await (await ext.hooks()).evaluate(() => chrome.storage.local.set({ tipsSeen: true }));
  const popup = await ext.context.newPage();
  await popup.setViewportSize({ width: 340, height: 440 });
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${demo.tabId}`);
  await popup.getByText(/MB|px/).first().waitFor({ timeout: 5000 }).catch(() => {});
  await popup.waitForTimeout(800);
  save('popup.png', await popup.screenshot());

  const preview = await ext.context.newPage();
  await preview.setViewportSize({ width: 1440, height: 900 });
  await preview.goto(`chrome-extension://${ext.extId}/preview.html?id=${cap.id}`);
  await preview.getByRole('button', { name: label(LANG, 'pv.downloadAs', { format: 'PNG' }) }).waitFor();
  await preview.waitForTimeout(1500);
  save('result.png', await preview.screenshot());

  await preview.getByRole('button', { name: msg(LANG, 'pv.chooseFormat') }).click();
  await preview.getByRole('menuitem', { name: label(LANG, 'pv.options.menu') }).click();
  await preview.getByRole('radio', { name: 'PDF' }).click();
  await preview.waitForTimeout(1500);
  save('export-pdf.png', await preview.screenshot());
  await preview.getByRole('radio', { name: 'PNG' }).click();
  await preview.getByRole('button', { name: msg(LANG, 'pv.options.close') }).click();

  // Crop mode: the whole page fits on screen; pull the bottom edge up to keep the top of the article.
  await preview.getByRole('button', { name: label(LANG, 'pv.crop', {}, { start: true }) }).click();
  await preview.waitForTimeout(400);
  const s1 = (await preview.locator('.h-s').boundingBox())!;
  await preview.mouse.move(s1.x + 7, s1.y + 7);
  await preview.mouse.down();
  await preview.mouse.move(s1.x + 7, s1.y - (s1.y - 140) * 0.62, { steps: 12 });
  await preview.mouse.up();
  await preview.waitForTimeout(300);
  save('crop.png', await preview.screenshot());
  await preview.getByRole('button', { name: msg(LANG, 'common.cancel'), exact: true }).click();
  await preview.waitForTimeout(300);

  // Scroll to the canvas chart (text only OCR can read) and drag a box over it in "Select text" mode.
  await preview.getByRole('button', { name: msg(LANG, 'pv.select') }).click();
  let box = (await preview.locator('.canvas').boundingBox())!;
  const z = box.width / rec.width;
  await preview.locator('.viewport').evaluate((el, top) => (el.scrollTop = top), chart.y0 * z - 260);
  await preview.waitForTimeout(500);
  box = (await preview.locator('.canvas').boundingBox())!;
  await preview.mouse.move(box.x + (chart.x0 - 30) * z, box.y + (chart.y0 - 20) * z);
  await preview.mouse.down();
  await preview.mouse.move(box.x + (chart.x1 + 30) * z, box.y + (chart.y1 + 20) * z, { steps: 12 });
  await preview.mouse.up();
  await preview.waitForTimeout(400);
  save('select-text.png', await preview.screenshot());


  // The annotation editor: a highlight box, an arrow, a numbered step, a callout and a pixelated redaction.
  await preview.waitForTimeout(3500); // let the "Copied" message from the last step fade
  await preview.getByRole('button', { name: msg(LANG, 'pv.move'), exact: true }).click();
  await preview.locator('.viewport').evaluate((el) => (el.scrollTop = 0));
  await preview.waitForTimeout(300);
  await preview.getByRole('button', { name: label(LANG, 'pv.annotate', {}, { start: true }) }).click();
  await preview.waitForTimeout(300);
  const at = async (key: string, x0: number, y0: number, x1: number, y1: number) => {
    const c = (await preview.locator('.canvas').boundingBox())!;
    await preview.keyboard.press(key);
    await preview.mouse.move(c.x + x0, c.y + y0);
    await preview.mouse.down();
    await preview.mouse.move(c.x + x1, c.y + y1, { steps: 8 });
    await preview.mouse.up();
  };
  const h1 = await demo.page.locator('h1').evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; });
  const by = await demo.page.locator('.byline').evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; });
  const zz = (await preview.locator('.canvas').boundingBox())!.width / rec.width;
  const k = s * zz;
  await at('r', (h1.x - 10) * k, (h1.y - 8) * k, (h1.x + h1.w + 10) * k, (h1.y + h1.h + 8) * k);
  await at('a', (h1.x + h1.w + 160) * k, (h1.y + 130) * k, (h1.x + h1.w + 20) * k, (h1.y + h1.h / 2) * k);
  await at('b', (by.x - 4) * k, (by.y - 3) * k, (by.x + by.w * 0.55) * k, (by.y + by.h + 3) * k);
  await preview.keyboard.press('v');
  await preview.mouse.click((await preview.locator('.canvas').boundingBox())!.x + 4, (await preview.locator('.canvas').boundingBox())!.y + 4);
  await preview.waitForTimeout(500);
  save('annotate.png', await preview.screenshot());
  await (await ext.hooks()).evaluate((id) => (globalThis as any).__lcPreviewTest.setEdits(id, undefined), cap.id!);

  const options = await ext.context.newPage();
  await options.setViewportSize({ width: 960, height: 900 });
  await options.goto(`chrome-extension://${ext.extId}/options.html`);
  await options.waitForTimeout(1000);
  save('settings.png', await options.screenshot());

  // Recording: the floating bar on the page while a tab records (test source; the bar is the real one).
  const hooks = await ext.hooks();
  await hooks.evaluate(() => chrome.storage.local.set({ recBarPos: { x: 349, y: 520 } }));
  await ext.sw.evaluate(() => (globalThis as any).__lcTest.saveSettings({ recordCountdown: false }));
  await demo.page.setViewportSize({ width: 960, height: 600 });
  await demo.page.bringToFront();
  // A clean page: dismiss the demo's cookie banner and chat bubble.
  await demo.page.evaluate(() => {
    scrollTo(0, 0);
    document.querySelectorAll<HTMLElement>('.cookie-banner, #cookie-banner, [class*="cookie" i], #launcher, [class*="chat" i]').forEach((e) => (e.style.display = 'none'));
  });
  await ext.sw.evaluate((t) => (globalThis as any).__lcTest.recStart(t), demo.tabId);
  await demo.page.locator('hushshot-recbar').waitFor();
  await demo.page.waitForTimeout(4300);
  save('record.png', await demo.page.screenshot());
  // A wider shot for the Chrome Web Store image, with the bar moved to the new centre.
  await demo.page.setViewportSize({ width: 1440, height: 900 });
  await demo.page.evaluate(() => {
    const h = document.querySelector('hushshot-recbar') as HTMLElement;
    Object.assign(h.style, { left: '589px', top: '520px', bottom: 'auto', transform: 'scale(1.6)', transformOrigin: 'center' });
  });
  await demo.page.waitForTimeout(1200);
  save('record-wide.png', await demo.page.screenshot());
  await ext.sw.evaluate(() => (globalThis as any).__lcTest.recControl('stop'));
});

/** The pictures only the website's guide uses (docs/guide.html), in English and at 2×. */
test('write guide screenshots', async ({ ext }) => {
  test.skip(LANG !== 'en', 'the guide is in English');
  const dir = join(OUT, 'guide');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const sw = (fn: string, ...args: unknown[]) => ext.sw.evaluate(([f, a]) => (globalThis as any).__lcTest[f as string](...(a as unknown[])), [fn, args] as const);
  await sw('saveSettings', { language: 'en', recordCountdown: false, recordMic: false });
  await (await ext.hooks()).evaluate(() => chrome.storage.local.set({ tipsSeen: true }));

  /** A 2× picture of a page, or of one part of it. */
  const shoot = async (page: Page, name: string, width: number, height: number, clip?: { x: number; y: number; width: number; height: number }) => {
    const cdp = await ext.context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    await page.waitForTimeout(500);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { ...clip, scale: 1 } }) });
    writeFileSync(join(dir, name), Buffer.from(data, 'base64'));
    await cdp.detach();
  };
  /** Numbered dots on the controls that the guide's list explains, in the same order. */
  const number = (page: Page, spots: { sel: string; at?: 'left' | 'right' | 'after'; text?: string }[]) =>
    page.evaluate((list) => {
      list.forEach(({ sel, at, text }, i) => {
        const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent!.includes(text))!;
        const r = el.getBoundingClientRect();
        const dot = document.createElement('div');
        dot.textContent = String(i + 1);
        const x = at === 'left' ? r.left : at === 'after' ? r.right + 16 : r.right;
        const y = at === 'after' ? r.top + r.height / 2 : r.top;
        dot.style.cssText = `position:absolute;z-index:99;left:${Math.max(2, Math.min(innerWidth - 24, x - 11))}px;top:${Math.max(2, y + scrollY - 11)}px;width:22px;height:22px;border-radius:50%;background:#141b26;color:#fff;font:700 12px/22px system-ui;text-align:center;box-shadow:0 0 0 2px #fff`;
        document.body.appendChild(dot);
      });
    }, spots);
  const result = async (id: string, width = 1280, height = 800) => {
    const p = await ext.context.newPage();
    await p.setViewportSize({ width, height });
    await p.goto(`chrome-extension://${ext.extId}/preview.html?id=${id}`);
    await p.getByRole('button', { name: /^Download / }).first().waitFor();
    await p.waitForTimeout(1200);
    return p;
  };

  // Choosing an area and an element on the page.
  const demo = await ext.open('demo.html');
  await demo.page.setViewportSize({ width: 1120, height: 700 });
  const pick = async (page: Page, tabId: number, req: Record<string, unknown>, name: string, act: () => Promise<void>) => {
    await page.bringToFront();
    const done = ext.capture(tabId, req as never);
    await Promise.race([page.locator('localcapture-overlay').waitFor({ state: 'attached' }), done.then((r) => Promise.reject(new Error(`${name}: ${r.error}`)))]);
    await act();
    await page.waitForTimeout(300);
    writeFileSync(join(dir, name), await page.screenshot());
    await page.keyboard.press('Escape');
    await done;
  };
  await demo.page.evaluate(() => {
    scrollTo(0, 0);
    document.querySelectorAll<HTMLElement>('.cookie-banner, #cookie-banner, [class*="cookie" i], #launcher, [class*="chat" i]').forEach((e) => (e.style.display = 'none'));
  });
  const head = (await demo.page.locator('h1').boundingBox())!;
  await pick(demo.page, demo.tabId, { mode: 'region' }, 'area.png', async () => {
    await demo.page.mouse.move(head.x - 24, head.y - 46);
    await demo.page.mouse.down();
    await demo.page.mouse.move(head.x + 860, head.y + 196, { steps: 10 });
  });
  await demo.page.mouse.up();
  await pick(demo.page, demo.tabId, { mode: 'element' }, 'element.png', async () => {
    await demo.page.mouse.move(head.x + 60, head.y + 20);
    await demo.page.mouse.move(head.x + 64, head.y + 24);
  });

  // An app page whose content scrolls inside a frame.
  const app = await ext.open('paged.html');
  await app.page.setViewportSize({ width: 1120, height: 700 });
  await app.page.evaluate(() => {
    document.title = 'Team docs';
    document.documentElement.style.cssText = 'height:100%;overflow:hidden';
    document.body.style.cssText = 'margin:0;height:100%;display:grid;grid-template:56px 1fr/220px 1fr;font:15px system-ui;background:#f3f5f8;color:#1d2a32';
    document.body.innerHTML =
      '<div style="grid-column:1/3;background:#1d2a32;color:#fff;padding:17px 20px;font-weight:700;box-sizing:border-box">Team docs</div>' +
      '<div style="padding:20px;line-height:2.3">Home<br><b>Trip planning</b><br>Packing lists<br>Maps<br>Archive</div>' +
      '<iframe src="/demo.html" title="Page" style="width:100%;height:100%;border:0;background:#fff"></iframe>';
  });
  const inner = app.page.frameLocator('iframe');
  await inner.locator('h1').waitFor();
  await pick(app.page, app.tabId, { mode: 'full', pickContainer: true }, 'scroll-area.png', async () => {
    await app.page.mouse.move(600, 380);
    await app.page.mouse.move(606, 384);
  });
  await app.page.close();

  // The result page: a tour, the download menu and the page breaks.
  const cap = await ext.capture(demo.tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'auto' } });
  expect(cap.ok, cap.error).toBe(true);
  await ext.record(cap.id!, true);
  const p = await result(cap.id!);
  await number(p, [
    { sel: '.actions .split .primary', at: 'left' },
    { sel: '.actions > button', text: 'Copy image' },
    { sel: '.actions > button', text: 'Copy text' },
    { sel: '.actions .icon-only' },
    { sel: '.seg button', text: 'Select text', at: 'left' },
    { sel: '.seg button', text: 'Crop' },
    { sel: '.toolbar > button', text: 'Annotate' },
    { sel: '.zoom button', at: 'left' },
  ]);
  await shoot(p, 'result-tour.png', 1280, 560);
  await p.close();

  const menu = await result(cap.id!, 1120, 700);
  await menu.getByRole('button', { name: 'Choose format' }).click();
  await shoot(menu, 'download-menu.png', 1120, 700, { x: 560, y: 0, width: 560, height: 350 });
  await menu.keyboard.press('Escape');
  await menu.close();
  await sw('saveSettings', { downloadFormat: 'pdf' });
  const pdf = await result(cap.id!, 1120, 760);
  await pdf.getByRole('button', { name: 'Choose format' }).click();
  await pdf.getByRole('menuitem', { name: /Download options/ }).click();
  await pdf.getByRole('button', { name: 'Fit page' }).click();
  await shoot(pdf, 'page-breaks.png', 1120, 760);
  await pdf.close();
  await sw('saveSettings', { downloadFormat: 'png' });

  // Private details found and listed, ready to hide.
  const priv = await ext.open('private.html');
  const acct = await ext.capture(priv.tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(acct.ok, acct.error).toBe(true);
  await priv.page.close();
  const red = await result(acct.id!, 1120, 640);
  await red.getByRole('button', { name: /^Annotate/ }).click();
  await red.getByRole('button', { name: /Find private info/ }).click();
  await red.getByRole('button', { name: 'Redact 4 items' }).waitFor();
  await shoot(red, 'private-info.png', 1120, 640);
  await red.close();
  await (await ext.hooks()).evaluate((id) => (globalThis as any).__lcPreviewTest.remove?.(id), acct.id!);

  // A short tab recording so the menu has one to list, then the recorder window for other windows and the screen.
  await demo.page.bringToFront();
  await demo.page.evaluate(() => scrollTo(0, 0));
  await sw('recStart', demo.tabId);
  await expect.poll(async () => ((await sw('recState')) as any)?.phase).toBe('recording');
  await demo.page.waitForTimeout(6000);
  await sw('recControl', 'stop');
  const recorder = await ext.context.newPage();
  await recorder.setViewportSize({ width: 420, height: 400 });
  await recorder.goto(`chrome-extension://${ext.extId}/screenrec.html?test=1`);
  await recorder.getByRole('button', { name: 'Choose what to record' }).waitFor();
  const card = await recorder.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('main')!);
    const b = r.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom };
  });
  await shoot(recorder, 'recorder.png', 420, 400, { x: 0, y: Math.max(0, card.top - 20), width: 420, height: card.bottom - card.top + 40 });
  await recorder.close();

  // The strip with the page address and date, at the bottom of a downloaded image.
  await demo.page.setViewportSize({ width: 900, height: 700 });
  const strip = await ext.capture(demo.tabId, { mode: 'visible', settings: { quality: 2, ocrMode: 'demand' } });
  expect(strip.ok, strip.error).toBe(true);
  // A made-up address: the demo page's own is this computer's.
  await ext.sw.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const r = indexedDB.open('localcapture');
      r.onsuccess = () => done(r.result);
    });
    const s = db.transaction('captures', 'readwrite').objectStore('captures');
    const req = s.get(id);
    req.onsuccess = () => s.put({ ...req.result, url: 'https://trailhead.example/guides/coast-trail' });
    await new Promise((done) => (s.transaction.oncomplete = done));
    db.close();
  }, strip.id!);
  const whole = decode((await ext.exportPng(strip.id!, { imageStamp: 'bottom' })).files[0].png);
  const cutH = Math.round((whole.width * 330) / 1280);
  writeFileSync(join(dir, 'address-date.png'), encode(crop(whole, 0, whole.height - cutH, whole.width, cutH)));
  await ext.sw.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const r = indexedDB.open('localcapture');
      r.onsuccess = () => done(r.result);
    });
    const tx = db.transaction('captures', 'readwrite');
    tx.objectStore('captures').delete(id);
    await new Promise((done) => (tx.oncomplete = done));
    db.close();
  }, strip.id!);

  // The list of everything that's saved, with a few more captures in it.
  for (const [title, dek, hue] of [
    ['Packing for a Windy Headland', 'What to wear, what to carry and what to leave at home on an exposed coast.', 150],
    ['Tide Tables, Explained', 'How to read one, and why the beach crossing depends on it.', 200],
    ['Five Quiet Campgrounds', 'Small, simple places to sleep within a short walk of the sea.', 290],
  ] as const) {
    const more = await ext.open(`demo.html?hue=${hue}`); // its own address: tabs are found by it
    await more.page.evaluate(
      ([title, dek, hue]) => {
        document.title = `${title} · Trailhead Journal`;
        document.querySelector('h1')!.textContent = title;
        document.querySelector('.dek')!.textContent = dek;
        document.querySelector<SVGElement>('.art')!.style.filter = `hue-rotate(${hue}deg)`;
      },
      [title, dek, hue] as const,
    );
    const out = await ext.capture(more.tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
    expect(out.ok, out.error).toBe(true);
    await more.page.close();
  }
  const library = await ext.context.newPage();
  await library.setViewportSize({ width: 1120, height: 560 });
  await library.goto(`chrome-extension://${ext.extId}/library.html`);
  await expect(library.locator('.cards img')).toHaveCount(5);
  await library.locator('.used').waitFor();
  await shoot(library, 'library.png', 1120, 560);
  await library.getByRole('searchbox').fill('beach');
  await library.locator('.found mark').first().waitFor();
  await shoot(library, 'search.png', 1120, 560);
  await library.close();

  // The menu, numbered. The captures dropped the page's size, so set it again for the estimate.
  await demo.page.setViewportSize({ width: 1281, height: 800 });
  await demo.page.setViewportSize({ width: 1280, height: 800 });
  const popup = await ext.context.newPage();
  await popup.setViewportSize({ width: 340, height: 560 });
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${demo.tabId}`);
  await popup.getByText(/MB/).first().waitFor();
  await popup.waitForTimeout(500);
  const tall = await popup.evaluate(() => Math.ceil(document.querySelector('main')!.getBoundingClientRect().bottom));
  await number(popup, [
    { sel: '.capture-main', at: 'left' },
    { sel: '.modes button', at: 'left' },
    { sel: '.quality select', at: 'left' },
    { sel: '.rec-btn', at: 'left' },
    { sel: '.rec-btn.alt' },
    { sel: '.record label:last-of-type', at: 'after' },
    { sel: '.recent a' },
    { sel: 'footer button', at: 'after' },
    { sel: 'header .icon-btn' },
  ]);
  await shoot(popup, 'menu-tour.png', 340, tall);
});
