import type { Page } from '@playwright/test';
import { expect, test, type Ext } from './harness';

const DAY = 86_400_000;
const lib = async (ext: Ext, hash = ''): Promise<Page> => {
  const p = await ext.context.newPage();
  await p.goto(`chrome-extension://${ext.extId}/library.html${hash}`);
  await p.getByRole('heading', { name: 'Captures and recordings' }).waitFor();
  return p;
};
const shoot = async (ext: Ext, path: string, mode: 'visible' | 'full' = 'full') => {
  const { page, tabId } = await ext.open(path);
  const cap = await ext.capture(tabId, { mode, settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  await page.close();
  return cap.id!;
};
const box = (p: Page) => p.getByRole('searchbox');
const cards = (p: Page) => p.locator('.cards li');
/** Change a stored capture directly. */
const patch = (ext: Ext, id: string, fields: object, copyTo?: string) =>
  ext.sw.evaluate(
    async ([i, f, to]) => {
      const db = await new Promise<IDBDatabase>((done) => {
        const r = indexedDB.open('localcapture');
        r.onsuccess = () => done(r.result);
      });
      const tx = db.transaction('captures', 'readwrite');
      const s = tx.objectStore('captures');
      const req = s.get(i as string);
      req.onsuccess = () => s.put({ ...req.result, ...(f as object), id: to ?? i });
      await new Promise((done) => (tx.oncomplete = done));
      db.close();
    },
    [id, fields, copyTo] as const,
  );

test('search finds captures by title, address and words, and opens them at the match', async ({ ext }) => {
  const demo = await shoot(ext, 'demo.html');
  const zh = await shoot(ext, 'wrapped.html', 'visible');
  const p = await lib(ext);
  await expect(cards(p)).toHaveCount(2);
  await box(p).fill('trailhead JOURNAL');
  await expect(cards(p)).toHaveCount(1);
  await expect(p.getByText('1 result', { exact: true })).toBeVisible();
  // "Delete all" would mean more than the results, so it isn't there while searching.
  await expect(p.getByRole('button', { name: /^Delete (all|older)/ })).toHaveCount(0);
  await box(p).fill('wrapped.html');
  await expect(cards(p).locator('a')).toHaveAttribute('href', new RegExp(`id=${zh}$`));
  await expect(cards(p).locator('.found')).toHaveCount(0); // found by its address
  await box(p).fill('nothinglikethis');
  await expect(p.getByText('Nothing found for “nothinglikethis”.')).toBeVisible();

  // Chinese on the second line of a paragraph: found, and highlighted where it stands.
  await box(p).fill('计算机');
  await expect(cards(p).locator('mark')).toHaveText('计算机');
  const [zhPage] = await Promise.all([ext.context.waitForEvent('page'), cards(p).locator('a').click()]);
  await expect(zhPage.locator('.match')).not.toHaveCount(0);
  const top = await zhPage.evaluate(() => {
    const c = document.querySelector('.canvas')!.getBoundingClientRect();
    const m = document.querySelector('.match')!.getBoundingClientRect();
    return ((m.top - c.top) / c.height) * 800;
  });
  expect(top).toBeGreaterThan(48); // the paragraph's first line ends at 50
  await zhPage.close();

  await box(p).fill('trail');
  await expect(cards(p).locator('mark').first()).toContainText(/trail/i);
  const [r] = await Promise.all([ext.context.waitForEvent('page'), cards(p).locator('a').first().click()]);
  await expect(r).toHaveURL(new RegExp(`preview\\.html\\?id=${demo}$`)); // the search isn't in the address
  const find = r.getByRole('group', { name: 'Matches for “trail”' });
  await expect(find).toContainText(/1 of \d+/);
  const total = Number(/of (\d+)/.exec((await find.textContent())!)![1]);
  expect(total).toBeGreaterThan(3);
  const inView = () =>
    r.evaluate(() => {
      const v = document.querySelector('.viewport')!.getBoundingClientRect();
      const m = document.querySelector('.match.now')!.getBoundingClientRect();
      return m.top >= v.top && m.bottom <= v.bottom;
    });
  await find.getByRole('button', { name: 'Previous match' }).click(); // round to the last one
  await expect(find).toContainText(`${total} of ${total}`);
  await expect.poll(inView).toBe(true);
  await find.getByRole('button', { name: 'Next match' }).click();
  await expect(find).toContainText(`1 of ${total}`);
  await expect.poll(inView).toBe(true);
  // Nothing of the search is kept.
  expect(await ext.sw.evaluate(async () => [await chrome.storage.session.get('find'), JSON.stringify(await chrome.storage.local.get()).includes('trail')])).toEqual([{}, false]);
  await r.keyboard.press('Escape');
  await expect(r.locator('.match')).toHaveCount(0);
  await r.reload();
  await r.locator('.canvas').waitFor();
  await r.waitForTimeout(500);
  await expect(r.locator('.match')).toHaveCount(0);
});

test('hidden text is not found, also right after it was hidden', async ({ ext }) => {
  const id = await shoot(ext, 'wrapped.html', 'visible');
  const p = await lib(ext);
  await box(p).fill('surname');
  await expect(cards(p)).toHaveCount(1);
  const edits = { v: 1, items: [{ id: 'r', kind: 'redact', mode: 'box', color: '#000', width: 1, opacity: 1, r: { x: 0, y: 150, width: 1280, height: 400 } }], beautify: null, rotate: 0, scale: 1 };
  await patch(ext, id, { edits });
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cards(p)).toHaveCount(0);
  await box(p).fill('计算机');
  await expect(cards(p)).toHaveCount(1);
  await patch(ext, id, { crop: { x: 0, y: 0, width: 1280, height: 45 } });
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cards(p)).toHaveCount(0);
});

test('space used, largest first, and deleting what is older', async ({ ext }) => {
  const id = await shoot(ext, 'wrapped.html', 'visible');
  const now = Date.now();
  await patch(ext, id, { title: 'Now', tileBytes: 2 * 1048576 });
  await patch(ext, id, { title: 'Forty days', createdAt: now - 40 * DAY, tileBytes: 5 * 1048576 }, `${id}a`);
  await patch(ext, id, { title: 'Two years', createdAt: now - 730 * DAY, tileBytes: 1048576 }, `${id}b`);
  const p = await lib(ext);
  await expect(p.getByText('8.0 MB used on this computer')).toBeVisible();
  const titles = () => cards(p).locator('b').allTextContents();
  await expect.poll(titles).toEqual(['Now', 'Forty days', 'Two years']);
  await p.getByRole('combobox', { name: 'Sort by' }).selectOption('largest');
  await expect.poll(titles).toEqual(['Forty days', 'Now', 'Two years']);

  let answer = false;
  const asked: string[] = [];
  p.on('dialog', (d) => (asked.push(d.message()), void (answer ? d.accept() : d.dismiss())));
  const older = async (name: string) => {
    await p.getByRole('button', { name: 'Delete older than…' }).click();
    await p.getByRole('menuitem', { name }).click();
  };
  await older('30 days');
  await expect.poll(() => asked.at(-1)).toContain('Delete 2 items saved before');
  await expect(cards(p)).toHaveCount(3); // said no
  answer = true;
  await older('1 year');
  await expect.poll(titles).toEqual(['Forty days', 'Now']);
  expect(asked.at(-1)).toContain('Delete 1 item saved before');
  await older('90 days');
  await expect(p.getByText(/^Nothing here was saved before/)).toBeVisible();
  expect(asked).toHaveLength(2);
  await older('30 days');
  await expect.poll(titles).toEqual(['Now']);
  // The menu closes with Escape and a click elsewhere.
  await p.getByRole('button', { name: 'Delete older than…' }).click();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('menuitem')).toHaveCount(0);
});
