import type { Page } from '@playwright/test';
import { decode, expect, pixel, test, type Ext } from './harness';

/** 0.12.0: address and date on images, "Save as", several at once, automatic download, large copies. */

const save = (ext: Ext, settings: object) => ext.sw.evaluate((s) => (globalThis as any).__lcTest.saveSettings(s), settings);
const shoot = async (ext: Ext, path = 'demo.html', settings: object = {}, mode: 'visible' | 'full' = 'full') => {
  const { page, tabId } = await ext.open(path);
  const cap = await ext.capture(tabId, { mode, settings: { quality: 1, ocrMode: 'demand', ...settings } });
  expect(cap.ok, cap.error).toBe(true);
  await page.close();
  return cap.id!;
};
const hook = async <T>(ext: Ext, name: string, ...args: unknown[]): Promise<T> =>
  (await ext.hooks()).evaluate(([n, a]) => (globalThis as any).__lcPreviewTest[n as string](...(a as unknown[])), [name, args] as const);
const downloads = (ext: Ext) => ext.sw.evaluate(async () => (await chrome.downloads.search({ orderBy: ['startTime'] })).map((d) => ({ state: d.state, mime: d.mime, size: d.fileSize })));
const openPage = async (ext: Ext, path: string): Promise<Page> => {
  const p = await ext.context.newPage();
  await p.goto(`chrome-extension://${ext.extId}/${path}`);
  return p;
};
const result = async (ext: Ext, id: string) => {
  const p = await openPage(ext, `preview.html?id=${id}`);
  await expect(p.getByRole('button', { name: /^Download (PNG|PDF|JPEG|WebP)/ }).first()).toBeEnabled();
  return p;
};
/** The search still finds the capture, and opens it with the right words highlighted. */
const searchWorks = async (ext: Ext, id: string) => {
  const p = await openPage(ext, 'library.html');
  await p.getByRole('searchbox').fill('coast trail');
  await expect(p.locator('.cards li a')).toHaveAttribute('href', new RegExp(`id=${id}$`));
  const [r] = await Promise.all([ext.context.waitForEvent('page'), p.locator('.cards li a').click()]);
  await expect(r.getByRole('group', { name: /^Matches for/ })).toContainText(/1 of \d+/);
  const at = await r.evaluate(() => {
    const c = document.querySelector('.canvas')!.getBoundingClientRect();
    return [...document.querySelectorAll('.match')].map((m) => {
      const b = m.getBoundingClientRect();
      // Without the box's own padding, as thousandths of the capture's width: the same at every zoom.
      return [b.left - c.left + 2, b.top - c.top + 1, b.width - 4, b.height - 2].map((v) => Math.round((v / c.width) * 1e3));
    });
  });
  await r.close();
  await p.close();
  expect(at.length).toBeGreaterThan(0);
  return at;
};

test('address and date: added to the image only, whose own pixels stay as they were', async ({ ext }) => {
  const id = await shoot(ext);
  const before = await hook(ext, 'fingerprint', id);
  const plain = decode((await ext.exportPng(id, { maxSegmentHeight: 16000 })).files[0].png);
  for (const where of ['top', 'bottom'] as const) {
    const img = decode((await ext.exportPng(id, { maxSegmentHeight: 16000, imageStamp: where })).files[0].png);
    const strip = img.height - plain.height;
    expect(img.width).toBe(plain.width);
    expect(strip).toBe(30); // one line at 1×
    const from = where === 'top' ? strip * img.width * 4 : 0;
    expect(img.data.subarray(from, from + plain.data.length).equals(plain.data), `${where}: the page itself`).toBe(true);
    // Something is written at both ends of the strip, on white.
    const y0 = where === 'top' ? 0 : plain.height;
    const dark = (x0: number, x1: number) => {
      let n = 0;
      for (let y = y0 + 3; y < y0 + strip - 3; y++) for (let x = x0; x < x1; x++) if (pixel(img, x, y)[0] < 128) n++;
      return n;
    };
    expect(dark(12, 200)).toBeGreaterThan(50);
    expect(dark(img.width - 140, img.width - 12)).toBeGreaterThan(50);
    expect(dark(500, 900)).toBe(0);
  }
  // Every part carries it, and the parts still hold the whole page.
  const parts = await ext.exportPng(id, { maxSegmentHeight: 1000, imageStamp: 'bottom' });
  const plainParts = await ext.exportPng(id, { maxSegmentHeight: 1000 });
  expect(parts.files.length).toBeGreaterThan(1);
  expect(parts.plan.cuts).toEqual(plainParts.plan.cuts);
  parts.files.forEach((f, i) => expect(decode(f.png).height).toBe(decode(plainParts.files[i].png).height + 30));
  for (const f of ['jpeg', 'webp']) {
    const r = await hook<{ files: unknown[] }>(ext, 'exportImages', id, { imageStamp: 'top' }, f);
    expect(r.files.length).toBeGreaterThan(0);
  }
  expect(await hook(ext, 'fingerprint', id)).toEqual(before);
});

test('PDF: the address opens the page, only when the footer is on', async ({ ext }) => {
  const id = await shoot(ext);
  const uris = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/\/URI <([0-9a-f]+)>/gi)].map((m) => Buffer.from(m[1], 'hex').toString());
  const on = await ext.exportPdf(id, { pdfStamp: true, pdfPageSize: 'a4' });
  expect(uris(on.pdf)).toEqual(on.plan.segments.map(() => expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/demo\.html$/)));
  expect((await ext.exportPdf(id, { pdfStamp: false })).pdf.toString('latin1')).not.toMatch(/\/Subtype \/Link|\/URI/);
});

test('"Save as" asks for one file, waits as long as it takes, and a cancelled one is not "Saved"', async ({ ext }) => {
  const id = await shoot(ext, 'demo.html', {}, 'visible');
  await save(ext, { saveAs: true });
  const p = await result(ext, id);
  // Chrome's own dialog can't be clicked in a test: stand in for it.
  await p.evaluate(() => {
    const w = window as any;
    w.asked = [];
    w.listeners = new Set();
    const d = chrome.downloads as any;
    d.onChanged.addListener = (f: unknown) => w.listeners.add(f);
    d.onChanged.removeListener = (f: unknown) => w.listeners.delete(f);
    d.search = async () => [{ state: 'in_progress' }];
    d.download = async (o: unknown) => (w.asked.push(o), w.asked.length);
    w.end = (state: string, error?: string) => w.listeners.forEach((f: any) => f({ id: w.asked.length, state: { current: state }, ...(error && { error: { current: error } }) }));
    w.alive = () => fetch(w.asked.at(-1).url).then((r) => r.ok, () => false);
  });
  const button = p.getByRole('button', { name: /^Download PNG/ }).first();
  const toast = p.locator('.toast');
  await button.click();
  await expect.poll(() => p.evaluate(() => (window as any).asked.length)).toBe(1);
  const asked = await p.evaluate(() => (window as any).asked[0]);
  expect(asked.saveAs).toBe(true);
  expect(asked.filename).toMatch(/^[^/]+\.png$/);
  // Longer than a normal download is waited for: nothing claimed yet, and the file is still there.
  await p.waitForTimeout(11_000);
  await expect(toast).toHaveCount(0);
  expect(await p.evaluate(() => (window as any).alive())).toBe(true);
  await p.evaluate(() => (window as any).end('interrupted', 'USER_CANCELED'));
  await expect(button).toBeEnabled();
  await expect(toast).toHaveCount(0);
  expect(await p.evaluate(() => (window as any).alive())).toBe(false);
  const saves = () => ext.sw.evaluate(async () => ((await chrome.storage.local.get('review')).review as { saves?: number } | undefined)?.saves ?? 0);
  expect(await saves()).toBe(0);

  await button.click();
  await expect.poll(() => p.evaluate(() => (window as any).asked.length)).toBe(2);
  await p.evaluate(() => (window as any).end('complete'));
  await expect(toast).toHaveText('Saved');
  await expect.poll(saves).toBe(1);
  // A real failure says so.
  await button.click();
  await expect.poll(() => p.evaluate(() => (window as any).asked.length)).toBe(3);
  await p.evaluate(() => (window as any).end('interrupted', 'FILE_NO_SPACE'));
  await expect(p.locator('.toast.err')).toContainText('FILE_NO_SPACE');
});

test('a long capture in parts goes to the usual folder without asking', async ({ ext }) => {
  const id = await shoot(ext);
  await save(ext, { saveAs: true, maxSegmentHeight: 1000 });
  const p = await result(ext, id);
  await p.evaluate(() => {
    const real = chrome.downloads.download.bind(chrome.downloads);
    (window as any).asked = [];
    (chrome.downloads as any).download = (o: chrome.downloads.DownloadOptions) => ((window as any).asked.push(o), real(o));
  });
  await p.getByRole('button', { name: /^Download PNG/ }).first().click();
  await expect(p.locator('.toast')).toHaveText('Saved to Downloads/Hushshot');
  const asked = await p.evaluate(() => (window as any).asked);
  expect(asked.length).toBeGreaterThan(1);
  for (const o of asked) expect(o).toMatchObject({ saveAs: false, filename: expect.stringMatching(/^Hushshot\//) });
  await expect.poll(async () => (await downloads(ext)).map((d) => d.state)).toEqual(asked.map(() => 'complete'));
});

test('tick several: download and delete only those, also among search results', async ({ ext }) => {
  const demo = await shoot(ext);
  const wrapped = await shoot(ext, 'wrapped.html', {}, 'visible');
  const article = await shoot(ext, 'article.html', {}, 'visible');
  const p = await openPage(ext, 'library.html');
  const cards = p.locator('.cards li');
  const card = (id: string) => cards.filter({ has: p.locator(`a[href$="${id}"]`) });
  const bar = p.locator('.picked');
  await expect(cards).toHaveCount(3);
  await expect(bar).toHaveCount(0);
  await card(demo).getByRole('checkbox').check();
  await card(wrapped).getByRole('checkbox').check();
  await expect(bar).toContainText('2 selected');
  const before = await hook(ext, 'fingerprint', demo);
  await bar.getByRole('button', { name: 'Download' }).click();
  await expect(p.getByText('2 items saved to your Downloads folder.')).toBeVisible();
  await expect(bar).toHaveCount(0);
  const got = await downloads(ext);
  expect(got.map((d) => [d.state, d.mime])).toEqual([
    ['complete', 'image/png'],
    ['complete', 'image/png'],
  ]);
  // The same files the result page makes.
  const sizes = await Promise.all([demo, wrapped].map(async (id) => (await ext.exportPng(id)).files[0].png.length));
  expect(got.map((d) => d.size).sort()).toEqual(sizes.sort());
  expect(await hook(ext, 'fingerprint', demo)).toEqual(before);

  // What's ticked but no longer on screen isn't touched.
  await bar.waitFor({ state: 'detached' });
  await card(demo).getByRole('checkbox').check();
  await p.getByRole('searchbox').fill('wrapped.html');
  await expect(cards).toHaveCount(1);
  await expect(bar).toHaveCount(0);
  await card(wrapped).getByRole('checkbox').check();
  await expect(bar).toContainText('1 selected');
  const asked: string[] = [];
  let yes = false;
  p.on('dialog', (d) => (asked.push(d.message()), void (yes ? d.accept() : d.dismiss())));
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('Delete the selected item?');
  await expect(cards).toHaveCount(1);
  yes = true;
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect(cards).toHaveCount(0);
  await p.getByRole('searchbox').fill('');
  await expect(cards).toHaveCount(2);
  await expect(card(demo)).toHaveCount(1);
  await expect(card(article)).toHaveCount(1);
  await card(demo).getByRole('checkbox').check();
  await bar.getByRole('button', { name: 'Select all shown' }).click();
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar).toHaveCount(0);
});

test('automatic download: saved without a result page, and still searchable and unchanged', async ({ ext }) => {
  await save(ext, { autoDownload: true, imageStamp: 'bottom', saveAs: true, copyFit: true });
  const pages = ext.context.pages().length;
  const id = await shoot(ext, 'demo.html', { openPreview: true });
  await expect.poll(async () => (await downloads(ext)).map((d) => d.state), { timeout: 20_000 }).toEqual(['complete']);
  expect(ext.context.pages().filter((p) => p.url().includes('preview.html')).length).toBe(0);
  expect(ext.context.pages().length).toBe(pages);
  const [d] = await downloads(ext);
  expect(d.mime).toBe('image/png');
  expect(d.size).toBe((await ext.exportPng(id, { imageStamp: 'bottom' })).files[0].png.length);
  const before = await hook(ext, 'fingerprint', id);
  const marks = await searchWorks(ext, id);

  // The same page captured with everything off: the same words in the same places.
  await save(ext, { autoDownload: false, imageStamp: 'none', saveAs: false, copyFit: false });
  expect(await hook(ext, 'fingerprint', id)).toEqual(before);
  await ext.sw.evaluate(
    (i) =>
      new Promise((done) => {
        const r = indexedDB.open('localcapture');
        r.onsuccess = () => {
          const tx = r.result.transaction('captures', 'readwrite');
          tx.objectStore('captures').delete(i);
          tx.oncomplete = () => (r.result.close(), done(null));
        };
      }),
    id,
  );
  const again = await shoot(ext);
  const marksAgain = await searchWorks(ext, again);
  expect(marksAgain.length).toBe(marks.length);
  marksAgain.forEach((m, i) => m.forEach((v, k) => expect(Math.abs(v - marks[i][k]), `match ${i}`).toBeLessThanOrEqual(1)));
  expect(await downloads(ext)).toHaveLength(1); // off again: nothing downloads by itself
});

test('automatic PDF waits for the words in pictures', async ({ ext }) => {
  await save(ext, { autoDownload: true, downloadFormat: 'pdf' });
  const id = await shoot(ext, 'ocr.html', { ocrMode: 'auto' }, 'visible');
  await expect.poll(async () => (await downloads(ext)).map((d) => [d.state, d.mime]), { timeout: 60_000 }).toEqual([['complete', 'application/pdf']]);
  const rec = await ext.record(id, true);
  expect(rec.words.some((w: { source: string }) => w.source === 'ocr')).toBe(true);
  expect((await downloads(ext))[0].size).toBe((await ext.exportPdf(id)).pdf.length);
});

test('automatic download: the file is kept while Chrome itself is asking where to save', async ({ ext }) => {
  await save(ext, { autoDownload: true });
  // Chrome set to ask about every download: it stays in progress until answered.
  await ext.sw.evaluate(() => {
    const w = globalThis as any;
    const d = chrome.downloads as any;
    w.listeners = new Set();
    d.onChanged.addListener = (f: unknown) => w.listeners.add(f);
    d.onChanged.removeListener = (f: unknown) => w.listeners.delete(f);
    d.search = async () => [{ state: 'in_progress' }];
    d.download = async (o: { url: string }) => ((w.asked = o), 1);
  });
  await shoot(ext, 'demo.html', { openPreview: true }, 'visible');
  await expect.poll(() => ext.sw.evaluate(() => !!(globalThis as any).asked)).toBe(true);
  const alive = () => ext.sw.evaluate(() => fetch((globalThis as any).asked.url).then((r) => r.ok, () => false));
  await new Promise((r) => setTimeout(r, 12_000));
  expect(await alive()).toBe(true);
  await ext.sw.evaluate(() => (globalThis as any).listeners.forEach((f: any) => f({ id: 1, state: { current: 'interrupted' }, error: { current: 'USER_CANCELED' } })));
  await expect.poll(alive).toBe(false);
  // Cancelled by the user: nothing went wrong, so nothing opens.
  expect(ext.context.pages().filter((p) => p.url().includes('preview.html?id')).length).toBe(0);
});

test('automatic download that fails opens the result page, with the capture safe', async ({ ext }) => {
  await save(ext, { autoDownload: true });
  await ext.sw.evaluate(() => {
    (chrome.downloads as any).download = async () => {
      throw new Error('Disk trouble');
    };
  });
  const opened = ext.context.waitForEvent('page', (p) => p.url().includes('unsaved') || p.url().includes('preview.html'));
  const id = await shoot(ext, 'demo.html', {}, 'visible');
  const p = await opened;
  await expect(p.locator('.toast.err')).toContainText('couldn’t be downloaded automatically');
  await expect(p).toHaveURL(new RegExp(`\\?id=${id}$`));
  await expect(p.getByRole('button', { name: /^Download PNG/ }).first()).toBeEnabled();
});

test('copying: full size as before, smaller only when asked or too large', async ({ ext }) => {
  const id = await shoot(ext, 'demo.html', { quality: 2 });
  const rec = await ext.record(id);
  type Copy = { width: number; height: number; scale: number };
  expect(rec.width * rec.height).toBeLessThan(25e6);
  expect(await hook<Copy>(ext, 'copyImage', id)).toEqual({ width: rec.width, height: rec.height, scale: 1 });
  expect(await hook<Copy>(ext, 'copyImage', id, { copyFit: true })).toEqual({ width: rec.width, height: rec.height, scale: 1 });
  const big = await shoot(ext, 'demo.html', { quality: 4 });
  const b = await ext.record(big);
  expect(b.width * b.height).toBeGreaterThan(25e6);
  const fit = await hook<Copy>(ext, 'copyImage', big, { copyFit: true, imageStamp: 'bottom' });
  expect(fit.width * fit.height).toBeLessThanOrEqual(25e6);
  expect(fit.width * fit.height).toBeGreaterThan(20e6);

  // On the page: the button says when it's smaller, and never refuses.
  await save(ext, { copyFit: true });
  const p = await result(ext, big);
  await ext.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.bringToFront();
  await p.getByRole('button', { name: 'Copy image' }).click();
  await expect(p.locator('.toast')).toContainText(/Image copied at \d+% of its size/, { timeout: 30_000 });
  const pasted = await p.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return bmp.width * bmp.height;
  });
  expect(pasted).toBeLessThanOrEqual(25e6);
  expect(pasted).toBeGreaterThan(20e6);
});
