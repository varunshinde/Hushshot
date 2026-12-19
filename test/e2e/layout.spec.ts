import { colorRuns, expect, pixel, rulerErrors, stack, test } from './harness';

const colorFor = (i: number): [number, number, number] => [(i * 67 + 40) % 256, (i * 131 + 90) % 256, (i * 29 + 160) % 256];

test('sticky header and fixed chat widget appear exactly once', async ({ ext }) => {
  const { tabId } = await ext.open('sticky.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, stickyMode: 'once', ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  expect(rec.height).toBe(6060 * 2);
  const img = stack((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files.map((f) => f.png));

  const header = colorRuns(img, 1000 * 2, [200, 30, 30]);
  expect(header, 'header bands').toEqual([{ start: 0, length: 120 }]);

  const chat = colorRuns(img, (1280 - 16 - 40) * 2, [30, 160, 90]);
  expect(chat.length, 'chat widget bands').toBe(1);
  expect(chat[0].length).toBe(160);
  expect(Math.abs(chat[0].start - (6060 - 16 - 80) * 2)).toBeLessThanOrEqual(2);

  // Content under the header area of later tiles is intact (ruler continuous).
  const ruler = rulerErrors({ ...img, data: img.data.subarray(120 * img.width * 4), height: img.height - 120 }, 2);
  expect(ruler.bad).toBe(0);
});

test('sticky "hide all" removes the header and the widget', async ({ ext }) => {
  const { tabId } = await ext.open('sticky.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 1, stickyMode: 'hide', ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const img = stack((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files.map((f) => f.png));
  expect(colorRuns(img, 1000, [200, 30, 30])).toEqual([]);
  expect(colorRuns(img, 1280 - 16 - 40, [30, 160, 90])).toEqual([]);
});

test('lazy-loaded images are all present', async ({ ext }) => {
  const { page, tabId } = await ext.open('lazy.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  expect(rec.warnings.join(' ')).not.toMatch(/didn't load/);
  const img = stack((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files.map((f) => f.png));
  const centers = await page.evaluate(() =>
    [...document.querySelectorAll('img')].map((i) => {
      const r = i.getBoundingClientRect();
      return { i: Number((i as HTMLImageElement).dataset.index), x: r.left + r.width / 2 + scrollX, y: r.top + r.height / 2 + scrollY };
    }),
  );
  expect(centers.length).toBe(24);
  for (const c of centers) {
    const got = pixel(img, c.x * 2, c.y * 2);
    const want = colorFor(c.i);
    expect(got, `image ${c.i}`).toEqual(want);
  }
});

test('inner scroll container: captures the full inner content', async ({ ext }) => {
  const { tabId } = await ext.open('inner-scroll.html');
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  expect(rec.height).toBe(9000 * 2);
  expect(rec.warnings.join(' ')).toMatch(/inner scroll container div#scroller/);
  const img = stack((await ext.exportPng(out.id!)).files.map((f) => f.png));
  expect(rulerErrors(img, 2).bad).toBe(0);
  const { plain } = await ext.text(out.id!);
  expect(plain).toContain('Message 1.');
  expect(plain).toContain('Message 90.');
  expect(plain).not.toContain('Inbox'); // sidebar is outside the container
});

test('user-picked scroll container overrides the guess', async ({ ext }) => {
  const { tabId } = await ext.open('inner-scroll.html');
  const out = await ext.capture(tabId, { mode: 'full', containerSelector: '#scroller', settings: { quality: 1, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  expect((await ext.record(out.id!)).height).toBe(9000);
});

for (const [engine, zoom, cdpStrategy] of [['auto', 1.5, 'scroll'], ['auto', 1.1, 'scroll'], ['auto', 1.5, 'beyond'], ['scroll', 1.5, 'scroll']] as const) {
  test(`page zoomed to ${Math.round(zoom * 100)}% in Chrome (${engine}, ${cdpStrategy}): nothing cut off, missing or blank`, async ({ ext }) => {
    const { page, tabId } = await ext.open('sticky.html');
    await ext.sw.evaluate(([id, z]) => chrome.tabs.setZoom(id, z), [tabId, zoom] as const);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(1280 / zoom + 1);
    const before = await page.evaluate(() => ({ width: innerWidth, height: document.documentElement.scrollHeight }));
    const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, engine, cdpStrategy, ocrMode: 'demand' } });
    expect(out.ok, out.error).toBe(true);
    const rec = await ext.record(out.id!);
    // Quality 2 on a page zoomed to 150% is 3 pixels per CSS pixel; captureVisibleTab uses the screen's own ratio.
    const scale: number = rec.scale;
    if (engine === 'auto') expect(scale).toBeCloseTo(2 * zoom, 4);
    expect(Math.abs(rec.width - before.width * scale)).toBeLessThanOrEqual(scale);
    expect(Math.abs(rec.height - before.height * scale)).toBeLessThanOrEqual(scale);
    const img = stack((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files.map((f) => f.png));
    if (engine === 'auto') {
      const skip = Math.round(60 * scale); // the ruler starts below the header
      // The last pixel row can be blank: a zoomed viewport isn't a whole number of CSS pixels high.
      expect(rulerErrors({ ...img, data: img.data.subarray(skip * img.width * 4), height: img.height - skip - 1 }, scale)).toEqual({ bad: 0, firstBad: [] });
    }
    // The header and the chat button reach the right edge: the width is all there.
    expect(colorRuns(img, img.width - 5, [200, 30, 30])).toHaveLength(1);
    expect(colorRuns(img, img.width - Math.round(56 * scale), [30, 160, 90])).toHaveLength(1);
  });
}

test('the page glides down once and back up once, without jumping', async ({ ext }) => {
  const { page, tabId } = await ext.open('article.html');
  const view = await page.evaluate(() => {
    const w = window as any;
    w.ys = [];
    addEventListener('scroll', () => w.ys.push(scrollY));
    return innerHeight;
  });
  const out = await ext.capture(tabId, { mode: 'full', settings: { quality: 2, ocrMode: 'demand' } });
  expect(out.ok, out.error).toBe(true);
  const ys = await page.evaluate(() => (window as any).ys as number[]);
  const turn = ys.indexOf(Math.max(...ys));
  expect(ys[turn]).toBe(25000 - view);
  expect(ys.slice(0, turn + 1).every((y, i, a) => !i || y >= a[i - 1]), 'down, never back').toBe(true);
  expect(ys.slice(turn).every((y, i, a) => !i || y <= a[i - 1]), 'up, never back').toBe(true);
  expect(Math.max(...ys.map((y, i) => (i ? Math.abs(y - ys[i - 1]) : 0)))).toBeLessThan(view);
  expect(ys.at(-1)).toBe(0);
});
