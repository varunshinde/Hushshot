import { colorRuns, expect, extensionDebuggerAttached, rulerErrors, stack, test, type CaptureReq, type Ext } from './harness';

/** Pages where something other than the page itself scrolls. Each shows a 5000px ruler that must come out whole. */
const CASES: [string, string][] = [
  ['a frame from the same site', 'frame.html'],
  ['a frame from another site', 'frame.html?host=localhost'],
  ['a panel inside a frame', 'frame.html?page=body-scroll.html'],
  ['the body, not the page', 'body-scroll.html'],
  ['a panel inside a web component', 'shadow-scroll.html'],
  ['a panel, on a page that also scrolls a little', 'nearly-scroll.html'],
  ['a page that snaps to its sections', 'snap.html'],
];

async function full(ext: Ext, tabId: number, req: Partial<CaptureReq> = {}) {
  const out = await ext.capture(tabId, { mode: 'full', ...req, settings: { quality: 2, ocrMode: 'demand', ...req.settings } });
  expect(out.ok, out.error).toBe(true);
  const rec = await ext.record(out.id!);
  const img = stack((await ext.exportPng(out.id!, { maxSegmentHeight: 16000 })).files.map((f) => f.png));
  return { rec, img, plain: (await ext.text(out.id!)).plain };
}

for (const [name, path] of CASES) {
  test(`captures all of ${name}`, async ({ ext }) => {
    const { page, tabId } = await ext.open(path);
    await page.waitForTimeout(300);
    const { rec, img, plain } = await full(ext, tabId);
    expect(rec.height).toBe(5000 * 2);
    expect(rulerErrors(img, 2)).toEqual({ bad: 0, firstBad: [] });
    expect(plain).toContain('Message 1.');
    expect(plain).toContain('Message 40.');
  });
}

/** What the framed page shows (its own header, once, and its own button, once) and nothing of the page around it. */
function checkFramedPicture(rec: Record<string, any>, img: ReturnType<typeof stack>) {
  const s = rec.scale;
  expect(rec.width).toBe((1280 - 200) * s);
  expect(rec.height).toBe(5000 * s);
  expect(colorRuns(img, img.width - 100 * s, [200, 30, 30]).map((r) => r.start)).toEqual([0]);
  const chat = colorRuns(img, img.width - 46 * s, [30, 160, 90]);
  expect(chat).toEqual([{ start: (5000 - 16 - 60) * s, length: 60 * s }]);
  for (let x = 0; x < img.width; x += 20) expect(colorRuns(img, x, [10, 20, 240], 3), `outer page at x=${x}`).toEqual([]);
}

const SETTINGS: [string, string, Record<string, unknown>][] = [
  ['same site, Sharp mode', 'frame.html', {}],
  ['another site, Sharp mode', 'frame.html?host=localhost', {}],
  ['another site, 4x', 'frame.html?host=localhost', { quality: 4 }],
  ['another site, no loading pass', 'frame.html?host=localhost', { lazyPrepass: false }],
  ['same site, Compatibility mode', 'frame.html', { engine: 'scroll' }],
];
for (const [name, path, settings] of SETTINGS) {
  test(`framed page is complete and clean (${name})`, async ({ ext }) => {
    const { page, tabId } = await ext.open(path);
    const frame = page.frames()[1];
    await frame.waitForSelector('#chat');
    await frame.evaluate(() => scrollTo(0, 700));
    const html = () => page.evaluate(() => document.documentElement.outerHTML);
    const before = await html();
    const { rec, img } = await full(ext, tabId, { settings });
    checkFramedPicture(rec, img);
    expect(rec.warnings.join(' ')).toContain('iframe#main');
    // Frames from other sites can't go above the display's own resolution, and the user is told.
    if (settings.quality === 4) expect(/own resolution/.test(rec.warnings.join(' '))).toBe(rec.scale < 4);
    // Both pages are as they were.
    expect(await html()).toBe(before);
    expect(await frame.evaluate(() => [scrollY, document.querySelectorAll('[data-lc-hide], [data-lc-hide-always], #__localcapture_prep').length])).toEqual([700, 0]);
  });
}

test('framed page is complete when Chrome is zoomed', async ({ ext }) => {
  const { page, tabId } = await ext.open('frame.html?host=localhost');
  await ext.sw.evaluate((id) => chrome.tabs.setZoom(id, 1.5), tabId);
  await page.waitForTimeout(500);
  const { rec, img } = await full(ext, tabId);
  expect(rec.scale).toBe(3);
  expect(rulerErrors({ ...img, height: img.height - 1 }, 3)).toEqual({ bad: 0, firstBad: [] });
  expect(Math.abs(rec.height - 15000)).toBeLessThanOrEqual(3);
});

test('a frame inside a frame from another site', async ({ ext }) => {
  // The inner frame.html frames frame-doc.html from its own site.
  const { page, tabId } = await ext.open('frame.html?host=localhost&page=frame.html');
  await page.waitForTimeout(500);
  const { rec, img } = await full(ext, tabId);
  expect([rec.width, rec.height]).toEqual([(1280 - 400) * 2, 10000]);
  expect(rulerErrors(img, 2)).toEqual({ bad: 0, firstBad: [] });
});

test('a frame in a scrolling article is captured when picked, and the page is captured otherwise', async ({ ext }) => {
  const { page, tabId } = await ext.open('article.html');
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.id = 'embed';
    f.src = `http://localhost:${location.port}/frame-doc.html`;
    f.style.cssText = 'position:absolute;left:100px;top:3000px;width:600px;height:1200px;border:3px solid #000;padding:5px;z-index:9';
    document.body.appendChild(f);
  });
  await page.frames()[1]?.waitForSelector('#chat');
  const auto = await ext.capture(tabId, { mode: 'full', settings: { quality: 1, ocrMode: 'demand' } });
  expect((await ext.record(auto.id!)).height).toBe(25000);
  const { rec, img } = await full(ext, tabId, { containerSelector: '#embed' });
  expect([rec.width, rec.height]).toEqual([1200, 10000]);
  expect(rulerErrors(img, 2)).toEqual({ bad: 0, firstBad: [] });
  expect(await page.evaluate(() => [scrollY, document.getElementById('embed')!.style.maxHeight])).toEqual([0, '']);
});

test('Compatibility mode says when a frame from another site needs Sharp mode', async ({ ext }) => {
  const { page, tabId } = await ext.open('frame.html?host=localhost');
  await page.waitForTimeout(300);
  const { rec } = await full(ext, tabId, { settings: { engine: 'scroll' } });
  expect(rec.warnings.join(' ')).toMatch(/iframe#main.*Turn on Sharp mode/);
});

test('a frame that does not scroll leaves the page capture as it was', async ({ ext }) => {
  const { page, tabId } = await ext.open('frame.html?host=localhost&page=private.html');
  await page.waitForTimeout(300);
  await page.frames()[1].evaluate(() => (document.body.innerHTML = 'short'));
  const { rec } = await full(ext, tabId);
  expect([rec.width, rec.height]).toEqual([2560, 1600]);
  expect(rec.warnings).toEqual([]);
});

test('cancelling in a framed page puts both pages back', async ({ ext }) => {
  const { page, tabId } = await ext.open('frame.html?host=localhost');
  const frame = page.frames()[1];
  await frame.waitForSelector('#chat');
  const before = await page.evaluate(() => document.documentElement.outerHTML);
  const out = await ext.capture(tabId, { mode: 'full', cancelAfterTiles: 2 });
  expect(out.cancelled).toBe(true);
  expect(await page.evaluate(() => document.documentElement.outerHTML)).toBe(before);
  expect(await frame.evaluate(() => [scrollY, !!document.getElementById('__localcapture_prep')])).toEqual([0, false]);
  expect(await extensionDebuggerAttached(ext, tabId)).toBe(false);
});

test('Esc inside a framed page from another site cancels', async ({ ext }) => {
  const { page, tabId } = await ext.open('frame.html?host=localhost');
  const frame = page.frames()[1];
  await frame.waitForSelector('#chat');
  const run = ext.capture(tabId, { mode: 'full' });
  await frame.waitForFunction(() => scrollY > 3000);
  await frame.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect((await run).cancelled).toBe(true);
});
