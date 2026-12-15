import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
  rmSync(OUT, { recursive: true, force: true });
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
