import { BASE, decode, expect, test } from './harness';

/**
 * Multi-page PDF quality on a page with mixed content: page breaks never cut
 * a line of text, or a picture that fits on one page. Paper pages all have the
 * same size and the image always fits them; 'Fit content' pages are exactly as
 * tall as their content. Text still lines up after blank areas are stretched.
 */

interface PdfPageGeom {
  width: number;
  height: number;
  /** Image placement in points (origin bottom-left). */
  img: { x: number; y: number; w: number; h: number };
}

async function pageGeometry(bytes: Buffer): Promise<PdfPageGeom[]> {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await lib.getDocument({ data: new Uint8Array(bytes) }).promise;
  const out: PdfPageGeom[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const ops = await p.getOperatorList();
    let m: number[] = [1, 0, 0, 1, 0, 0];
    let img: PdfPageGeom['img'] | null = null;
    ops.fnArray.forEach((fn, j) => {
      if (fn === lib.OPS.transform) m = ops.argsArray[j] as number[];
      if (fn === lib.OPS.paintImageXObject) img = { x: m[4], y: m[5], w: m[0], h: m[3] };
    });
    out.push({ width: p.view[2], height: p.view[3], img: img! });
  }
  return out;
}

type Word = { text: string; x: number; y: number; w: number; h: number; source: string };

const SCENARIOS = [
  { paper: 'a4', margins: 'none' },
  { paper: 'a4', margins: 'normal' },
  { paper: 'letter', margins: 'small' },
] as const;

test.setTimeout(240_000);

test('paper PDF pages: same width, image fits, no cut text lines or pictures', async ({ ext }) => {
  const { page, tabId } = await ext.open('paged.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  const words: Word[] = rec.words.filter((w: Word) => w.source === 'dom');
  // Image boxes (image px), which stay whole when they fit a page.
  const imgs: [number, number][] = await page.evaluate((s) => [...document.querySelectorAll('img')].map((el) => {
    const r = el.getBoundingClientRect();
    return [(r.top + scrollY) * s, (r.bottom + scrollY) * s] as [number, number];
  }), rec.scale);

  for (const sc of SCENARIOS) {
    const { pdf, plan } = await ext.exportPdf(out.id!, { pdfPageSize: sc.paper, pdfMargins: sc.margins, pdfOrientation: 'auto', pdfSmaller: true, segmentOverlap: 0 });
    const pages = await pageGeometry(pdf);
    expect(pages.length).toBe(plan.segments.length);
    const margin = { none: 0, small: 18, normal: 36 }[sc.margins];
    const k = pages[0].img.w / rec.width;
    const capacityPx = (pages[0].height - 2 * margin) / k;

    const gaps = pages.map((p) => p.img.y - margin); // top-aligned: bottom gap in points
    const cutWords = plan.cuts.filter((c: number) => words.some((w) => c > w.y + 1 && c < w.y + w.h - 1));
    const cutImages = plan.cuts.filter((c: number) => imgs.some(([a, b]) => b - a <= capacityPx && c > a + 1 && c < b - 1));
    const gapPx = gaps.slice(0, -1).map((g) => g / k);
    console.log(
      `${sc.paper}/${sc.margins}: ${pages.length} pages, sizes ${[...new Set(pages.map((p) => `${p.width.toFixed(1)}x${p.height.toFixed(1)}`))].join(',')}, ` +
        `image widths ${[...new Set(pages.map((p) => p.img.w.toFixed(2)))].join(',')}, ` +
        `bottom gaps (px, excl. last) ${gapPx.map((g) => g.toFixed(0)).join(' ')}, ` +
        `cut words ${cutWords.length}, cut images ${cutImages.length}/${plan.cuts.length}`,
    );

    // Every page has the same paper size and the image at the same width and left edge.
    for (const p of pages) {
      expect(p.width).toBeCloseTo(pages[0].width, 1);
      expect(p.height).toBeCloseTo(pages[0].height, 1);
      expect(p.img.w).toBeCloseTo(pages[0].width - 2 * margin, 1);
      expect(p.img.x).toBeCloseTo(margin, 1);
      // The image always fits inside the page margins.
      expect(p.img.y).toBeGreaterThanOrEqual(margin - 0.5);
      expect(p.img.y + p.img.h).toBeCloseTo(p.height - margin, 1);
    }
    // No page break passes through a line of text.
    expect(cutWords).toEqual([]);
    expect(cutImages).toEqual([]);
    expect(plan.cutsThrough).toEqual([]);
    // Pages are reasonably full, also where a tall figure moved to the next one.
    expect(gapPx.reduce((n, g) => n + g, 0) / gapPx.length).toBeLessThan(capacityPx * 0.15);
  }
});

test('breaks placed by hand never make paper pages overflow', async ({ ext }) => {
  const { tabId } = await ext.open('paged.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  // Parts several paper pages tall, as in captures from before images and PDFs had breaks of their own.
  const userCuts = [7000, 15000];
  const hooks = await ext.hooks();
  await hooks.evaluate(([id, cuts]) => (globalThis as any).__lcPreviewTest.setPdfBreaks(id, cuts), [out.id!, userCuts] as const);

  const { pdf, plan } = await ext.exportPdf(out.id!, { pdfPageSize: 'a4', pdfMargins: 'normal', pdfOrientation: 'auto', pdfSmaller: true, segmentOverlap: 40 });
  const pages = await pageGeometry(pdf);
  expect(pages.length).toBe(plan.segments.length);
  for (const c of userCuts) expect(plan.cuts).toContain(c);
  const k = pages[0].img.w / rec.width;
  for (const p of pages) {
    expect(p.img.w).toBeCloseTo(595.28 - 72, 1);
    expect(p.img.y, 'image stays inside the bottom margin').toBeGreaterThanOrEqual(36 - 0.5);
    expect(p.img.y + p.img.h).toBeCloseTo(841.89 - 36, 1);
    expect(p.img.h / k).toBeLessThanOrEqual((841.89 - 72) / k + 1);
  }
});

test('"page address and date" footer on every page, below the image', async ({ ext }) => {
  const { tabId } = await ext.open('paged.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const { pdf, plan } = await ext.exportPdf(out.id!, { pdfPageSize: 'a4', pdfMargins: 'none', pdfStamp: true, pdfSmaller: true, segmentOverlap: 0 });
  const pages = await pageGeometry(pdf);
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await lib.getDocument({ data: new Uint8Array(pdf) }).promise;
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    const items = (tc.items as any[]).filter((it) => 'str' in it);
    const footer = items.filter((it) => it.transform[5] < 18);
    const text = footer.map((it) => it.str).join(' ');
    expect(text).toContain(`${BASE.replace('http://', '')}/paged.html`);
    expect(text).toContain(`Page ${i} of ${plan.segments.length}`);
    // The image sits above the footer band.
    expect(pages[i - 1].img.y).toBeGreaterThanOrEqual(18 - 0.5);
  }
});

const open = async (pdf: Buffer) => {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return { lib, doc: await lib.getDocument({ data: new Uint8Array(pdf) }).promise };
};

test('"Fit content" is the default: pages as tall as their content, breaks stay where the user puts them', async ({ ext }) => {
  const { tabId } = await ext.open('paged.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  const check = (pages: PdfPageGeom[], margin: number) => {
    for (const p of pages) {
      expect(p.width).toBe(595);
      expect(p.img.x).toBeCloseTo(margin, 1);
      // Only rounding to a whole point is left over.
      expect(p.height - p.img.h - 2 * margin).toBeGreaterThanOrEqual(-0.05);
      expect(p.height - p.img.h - 2 * margin).toBeLessThan(1.01);
    }
  };
  const auto = await ext.exportPdf(out.id!, { pdfSmaller: true });
  const pages = await pageGeometry(auto.pdf);
  expect(pages.length).toBe(auto.plan.segments.length);
  expect(auto.plan.cutsThrough).toEqual([]);
  expect(new Set(pages.map((p) => p.height)).size).toBeGreaterThan(1);
  for (const p of pages) expect(p.height).toBeLessThanOrEqual(842);
  check(pages, 0);

  // A page ended far too early by hand is simply short, and one can be taller than A4.
  const hooks = await ext.hooks();
  const tall = auto.plan.capacity + 900;
  await hooks.evaluate(([id, cuts]) => (globalThis as any).__lcPreviewTest.setPdfBreaks(id, cuts), [out.id!, [700, 700 + tall]] as const);
  const hand = await ext.exportPdf(out.id!, { pdfSmaller: true, pdfMargins: 'small' });
  expect(hand.plan.cuts.slice(0, 2)).toEqual([700, 700 + tall]);
  const handPages = await pageGeometry(hand.pdf);
  check(handPages, 18);
  expect(handPages[0].height).toBeLessThan(230);
  expect(handPages[1].height).toBeGreaterThan(842);
  // PDF breaks leave image parts alone.
  const png = await ext.plan(out.id!, {}, 'png');
  expect(png.cuts).not.toContain(700);
  expect(png.segments.at(-1).y1).toBe(rec.height);
});

test('A4 pages with stretched blank areas: every pixel row is accounted for and text lines up with the picture', async ({ ext }) => {
  const { tabId } = await ext.open('paged.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 1, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  const full = decode((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files[0].png);
  const { pdf, plan } = await ext.exportPdf(out.id!, { pdfPageSize: 'a4', pdfSmaller: false });
  const { lib, doc } = await open(pdf);
  let stretched = 0;
  let compared = 0;
  for (let i = 0; i < plan.segments.length; i++) {
    const { y0, y1 } = plan.segments[i];
    if (y1 > full.height) break;
    const page = await doc.getPage(i + 1);
    const ops = await page.getOperatorList();
    const at = ops.fnArray.indexOf(lib.OPS.paintImageXObject);
    const img: { width: number; height: number; data: Uint8Array } = await new Promise((done) => page.objs.get(ops.argsArray[at][0], done));
    const bytes = img.data.length / (img.width * img.height);
    const k = page.view[2] / img.width;
    if (img.height !== y1 - y0) stretched++;
    expect(img.height).toBeLessThanOrEqual(Math.floor(page.view[3] / k));
    const words = rec.words.filter((w: Word) => w.y > y0 + 2 && w.y + w.h < y1 - 2);
    const items = ((await page.getTextContent()).items as any[]).filter((it) => 'str' in it && it.str.trim());
    for (const w of words.filter((_: unknown, n: number) => n % 25 === 0)) {
      // Where the PDF says this word is, the picture shows the same pixels as the capture.
      // (pdf.js joins neighbouring words into one item.)
      const found = items.filter((it) => it.str.includes(w.text) && it.transform[4] / k <= w.x + 1 && (it.transform[4] + it.width) / k >= w.x + w.w - 1);
      const same = found.some((it) => {
        // Word boxes can start at half a pixel, so either neighbouring row may be the one they round to.
        const at = (page.view[3] - it.transform[5]) / k - w.h;
        return [Math.floor(at), Math.ceil(at)].some((top) => {
          let diff = 0;
          let n = 0;
          for (let dy = 2; dy < w.h - 2; dy += 2)
            for (let dx = 1; dx < w.w - 1; dx += 2, n++) {
              const a = img.data[((top + dy) * img.width + Math.round(w.x) + dx) * bytes];
              const b = full.data[((Math.floor(w.y) + dy) * full.width + Math.round(w.x) + dx) * 4];
              if (Math.abs(a - b) > 8) diff++;
            }
          return diff <= n * 0.02;
        });
      });
      expect(same, `"${w.text}" on page ${i + 1}`).toBe(true);
      compared++;
    }
  }
  console.log(`${stretched} of ${plan.segments.length} pages adjusted, ${compared} words compared`);
  expect(stretched).toBeGreaterThan(0);
  expect(compared).toBeGreaterThan(30);
});
