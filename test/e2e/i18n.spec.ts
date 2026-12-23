import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type Ext } from './harness';
import { LANGS } from '../../src/i18n/langs';
import { msg } from './lang';

/**
 * Screenshots every screen in every language and lists text that is cut off or runs off the page
 * (run with LANGSHOTS=1; pictures go to LANGSHOTS_OUT or ./test-results/langshots).
 */
test.skip(!process.env.LANGSHOTS, 'set LANGSHOTS=1 to screenshot every screen in every language');
test.setTimeout(900_000);

const OUT = resolve(process.env.LANGSHOTS_OUT ?? resolve(import.meta.dirname, '../../test-results/langshots'));
const only = process.env.LANGSHOTS_ONLY?.split(',');

const sw = <T>(ext: Ext, fn: string, ...args: unknown[]) =>
  ext.sw.evaluate(([f, a]) => (globalThis as any).__lcTest[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Text that is clipped by its box, or that sits outside the window. */
async function overflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('.viewport, video, canvas, svg, [dir="auto"], .url')) continue;
      // (page titles and addresses are the page's own text, shortened with … on purpose)
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!own) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const text = (el.textContent ?? '').trim().slice(0, 60);
      const clips = !['visible', 'auto', 'scroll'].includes(cs.overflowX) || cs.textOverflow === 'ellipsis';
      if (clips && el.scrollWidth > el.clientWidth + 1) out.push(`cut off: "${text}" (${el.scrollWidth}>${el.clientWidth})`);
      if (r.right > vw + 1 || r.left < -1) out.push(`off the page: "${text}" (${Math.round(r.left)}–${Math.round(r.right)} of ${vw})`);
    }
    return [...new Set(out)];
  });
}

test('every screen in every language', async ({ ext }) => {
  ext.context.setDefaultTimeout(30_000); // a missing screen fails quickly instead of using up the whole test
  const report: string[] = [];
  const shot = async (page: Page, lang: string, name: string, el?: string) => {
    mkdirSync(join(OUT, lang), { recursive: true });
    const file = join(OUT, lang, `${name}.png`);
    if (el) await page.locator(el).first().screenshot({ path: file });
    else await page.screenshot({ path: file });
    for (const p of await overflow(page)) report.push(`${lang} ${name}: ${p}`);
  };

  const demo = await ext.open('demo.html');
  await demo.page.setViewportSize({ width: 1280, height: 800 });
  await sw(ext, 'saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false, quality: 2 });
  const cap = await ext.capture(demo.tabId, { mode: 'full', settings: { quality: 2 } });
  expect(cap.ok, cap.error).toBe(true);
  const { id: recId } = await sw<{ id: string }>(ext, 'recStart', demo.tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(2500);
  expect((await sw<{ saved: boolean }>(ext, 'recControl', 'stop')).saved).toBe(true);
  for (const p of ext.context.pages()) if (p.url().includes('/recording.html')) await p.close();

  for (const { code } of LANGS) {
    if (only && !only.includes(code)) continue;
    await sw(ext, 'saveSettings', { language: code });
    const hooks = await ext.hooks();

    // Toolbar popup, first with the one-time tips, then without.
    await hooks.evaluate(() => chrome.storage.local.remove(['tipsSeen', 'privacySeen']));
    const popup = await ext.context.newPage();
    await popup.setViewportSize({ width: 800, height: 600 });
    await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${demo.tabId}`);
    await popup.waitForTimeout(1200);
    await shot(popup, code, 'popup-privacy', 'body');
    await popup.locator('.privacy-note button').click();
    await popup.locator('.tips').waitFor();
    await shot(popup, code, 'popup-tips', 'body');
    await hooks.evaluate(() => chrome.storage.local.set({ tipsSeen: true }));
    await popup.reload();
    await popup.waitForTimeout(1200);
    await shot(popup, code, 'popup', 'body');
    await popup.close();

    // Every saved capture and recording.
    const library = await ext.context.newPage();
    await library.setViewportSize({ width: 1000, height: 560 });
    await library.goto(`chrome-extension://${ext.extId}/library.html`);
    await library.locator('.cards img').first().waitFor();
    await library.waitForTimeout(300);
    await shot(library, code, 'library');
    await library.locator('.older > button').click();
    await shot(library, code, 'library-older');
    await library.keyboard.press('Escape');
    await library.locator('.search').fill('nothinglikethis');
    await library.locator('.empty small').waitFor();
    await shot(library, code, 'library-nothing');
    await library.locator('.search').fill('trail');
    await library.locator('.found mark').first().waitFor();
    await library.waitForTimeout(300);
    await shot(library, code, 'library-search');
    const [match] = await Promise.all([ext.context.waitForEvent('page'), library.locator('.cards a:has(mark)').first().click()]);
    await match.setViewportSize({ width: 1280, height: 800 });
    await match.locator('.match.now').waitFor();
    await match.waitForTimeout(600);
    await shot(match, code, 'result-search');
    await match.close();
    await library.close();

    // Settings, every tab.
    const options = await ext.context.newPage();
    await options.setViewportSize({ width: 960, height: 900 });
    await options.goto(`chrome-extension://${ext.extId}/options.html`);
    await options.waitForTimeout(800);
    const tabs = options.locator('nav.side > a');
    const n = await tabs.count();
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).click();
      await options.waitForTimeout(300);
      await options.screenshot({ path: join(OUT, code, `settings-${i + 1}.png`), fullPage: true });
      for (const p of await overflow(options)) report.push(`${code} settings-${i + 1}: ${p}`);
    }
    await options.close();

    // Result page: main view, download options, the ⋯ menu, the annotation bar and the private-info panel.
    const pv = await ext.context.newPage();
    await pv.setViewportSize({ width: 1280, height: 800 });
    await pv.goto(`chrome-extension://${ext.extId}/preview.html?id=${cap.id}`);
    await pv.locator('.canvas').waitFor();
    await pv.waitForTimeout(1200);
    await shot(pv, code, 'result');
    await pv.getByRole('button', { name: msg(code, 'pv.chooseFormat') }).click();
    await pv.waitForTimeout(300);
    await shot(pv, code, 'result-format-menu');
    await pv.getByRole('menuitem', { name: msg(code, 'pv.options.menu') }).click();
    await pv.waitForTimeout(800);
    await shot(pv, code, 'result-download-options');
    await pv.getByRole('button', { name: msg(code, 'pv.options.close') }).click();
    await pv.getByRole('button', { name: msg(code, 'pv.more') }).click();
    await pv.waitForTimeout(300);
    await shot(pv, code, 'result-more-menu');
    await pv.keyboard.press('Escape');
    await pv.getByTitle(msg(code, 'pv.annotate.title')).click();
    await pv.waitForTimeout(400);
    await shot(pv, code, 'result-annotate');
    await pv.getByTitle(msg(code, 'ann.private.title')).click();
    await pv.waitForTimeout(600);
    await shot(pv, code, 'result-private-info');
    await pv.close();

    // The rating pop-up, for a regular user who just saved a file, and after a low rating.
    await hooks.evaluate(() => chrome.storage.local.set({ review: { first: Date.now() - 864e6, saves: 4, days: ['2020-01-01', '2020-01-02'], asks: 0 } }));
    const rate = await ext.context.newPage();
    await rate.setViewportSize({ width: 1000, height: 640 });
    await rate.goto(`chrome-extension://${ext.extId}/preview.html?id=${cap.id}`);
    await rate.locator('.canvas').waitFor();
    await rate.locator('.top button.primary').first().click(); // Download: waits until it's ready
    await rate.locator('dialog.review').waitFor();
    await rate.waitForTimeout(400);
    await shot(rate, code, 'review');
    await rate.locator('.stars button').nth(1).click();
    await shot(rate, code, 'review-low');
    await rate.close();

    // The recording's own page and the window/screen recorder.
    const recPage = await ext.context.newPage();
    await recPage.setViewportSize({ width: 1100, height: 800 });
    await recPage.goto(`chrome-extension://${ext.extId}/recording.html?id=${recId}`);
    await recPage.locator('video').waitFor();
    await recPage.waitForTimeout(800);
    await shot(recPage, code, 'recording');
    await recPage.close();
    const sr = await ext.context.newPage();
    await sr.setViewportSize({ width: 480, height: 560 });
    await sr.goto(`chrome-extension://${ext.extId}/screenrec.html?test=1`);
    await sr.waitForTimeout(800);
    await shot(sr, code, 'screen-recorder');
    await sr.close();

    // The floating bar on a page while a tab records.
    await demo.page.bringToFront();
    await sw(ext, 'recStart', demo.tabId);
    await demo.page.locator('hushshot-recbar').waitFor();
    await demo.page.waitForTimeout(1500);
    const bar = demo.page.locator('hushshot-recbar');
    await bar.screenshot({ path: join(OUT, code, 'record-bar.png') });
    await sw(ext, 'recControl', 'discard');
    await demo.page.waitForTimeout(500);
  }

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'report.txt'), report.join('\n') + '\n');
  console.log(`langshots: ${report.length} layout notes, written to ${OUT}`);
});
