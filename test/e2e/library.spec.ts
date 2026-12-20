import type { Page } from '@playwright/test';
import { expect, test, type Ext } from './harness';

/** What's kept in the browser: the list of it, deleting it completely, and the one-time note about it. */

/** Every key in the picture store, and every video folder. */
async function stored(ext: Ext): Promise<{ captures: string[]; blobs: string[]; folders: string[] }> {
  return ext.sw.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const r = indexedDB.open('localcapture');
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    });
    const keys = (s: string) =>
      new Promise<string[]>((done, fail) => {
        const r = db.transaction(s).objectStore(s).getAllKeys();
        r.onsuccess = () => done(r.result.map(String));
        r.onerror = () => fail(r.error);
      });
    const out = { captures: await keys('captures'), blobs: await keys('blobs'), folders: [] as string[] };
    db.close();
    const all = await (await navigator.storage.getDirectory()).getDirectoryHandle('recordings', { create: true });
    for await (const [name] of all as any) out.folders.push(name);
    return out;
  });
}
const putBlob = (ext: Ext, key: string) =>
  ext.sw.evaluate(async (k) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const r = indexedDB.open('localcapture');
      r.onsuccess = () => done(r.result);
    });
    const tx = db.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').put(new Blob(['x']), k);
    await new Promise((done) => (tx.oncomplete = done));
    db.close();
  }, key);
const sw = (ext: Ext, fn: string, ...args: unknown[]) =>
  ext.sw.evaluate(([f, a]) => (globalThis as any).__lcTest[f as string](...(a as unknown[])), [fn, args] as const) as Promise<any>;

async function record(ext: Ext, tabId: number): Promise<string> {
  await sw(ext, 'saveSettings', { recordCountdown: false, recordMic: false });
  const { id } = await sw(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw(ext, 'recState'))?.elapsedMs ?? 0, { timeout: 20_000 }).toBeGreaterThan(1500);
  return id;
}
async function openLibrary(ext: Ext, hash = ''): Promise<Page> {
  const p = await ext.context.newPage();
  await p.goto(`chrome-extension://${ext.extId}/library.html${hash}`);
  await p.getByRole('heading', { name: 'Captures and recordings' }).waitFor();
  return p;
}

test('cancelled and failed captures leave nothing behind', async ({ ext }) => {
  const { page, tabId } = await ext.open('sticky.html');
  const out = await ext.capture(tabId, { mode: 'full', cancelAfterTiles: 3, settings: { quality: 1 } });
  expect(out.cancelled).toBe(true);
  expect(await stored(ext)).toEqual({ captures: [], blobs: [], folders: [] });

  // The tab closes halfway through.
  const running = ext.capture(tabId, { mode: 'full', settings: { quality: 1 } });
  await expect.poll(async () => (await stored(ext)).blobs.length, { intervals: [20] }).toBeGreaterThan(0);
  await page.close();
  expect((await running).ok).toBe(false);
  expect(await stored(ext)).toEqual({ captures: [], blobs: [], folders: [] });
});

test('files that belong to no capture are cleaned up, others are kept', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  const before = await stored(ext);
  const old = (Date.now() - 60_000).toString(36) + '-abc';
  const later = (Date.now() + 600_000).toString(36) + '-abc';
  for (const k of [`${old}/t0`, `${old}/vector.pdf`, `${later}/t0`]) await putBlob(ext, k);
  await ext.sw.evaluate(async (id) => {
    const all = await (await navigator.storage.getDirectory()).getDirectoryHandle('recordings', { create: true });
    await all.getDirectoryHandle(id, { create: true });
  }, old);
  expect(await sw(ext, 'cleanUp')).toBe(3);
  const after = await stored(ext);
  // A capture that started after the cleanup did may still be running, so its pieces stay.
  expect(after.blobs.sort()).toEqual([...before.blobs, `${later}/t0`].sort());
  expect(after.captures).toEqual(before.captures);
  expect(after.folders).toEqual([]);
});

test('deleting a capture also deletes its print-style PDF', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  const cap = await ext.capture(tabId, { mode: 'full', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  await page.bringToFront();
  await sw(ext, 'printPdf', cap.id!);
  expect((await stored(ext)).blobs).toContain(`${cap.id}/vector.pdf`);
  const p = await ext.context.newPage();
  await p.goto(`chrome-extension://${ext.extId}/preview.html?id=${cap.id}`);
  await p.getByRole('button', { name: 'More actions' }).click();
  p.on('dialog', (d) => void d.accept());
  await p.getByRole('menuitem', { name: 'Delete capture' }).click();
  await expect.poll(() => stored(ext)).toEqual({ captures: [], blobs: [], folders: [] });
});

test('the list shows every capture and recording, and deletes one or all of them', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
    expect(cap.ok, cap.error).toBe(true);
    ids.push(cap.id!);
  }
  await page.bringToFront();
  const recId = await record(ext, tabId);
  await sw(ext, 'recControl', 'stop');

  // From the menu: the latest three, and a link to the rest.
  const popup = await ext.context.newPage();
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${tabId}`);
  await expect(popup.locator('.recent a')).toHaveCount(3);
  const [p] = await Promise.all([ext.context.waitForEvent('page'), popup.getByRole('link', { name: 'Recent: See all' }).click()]);
  await expect(p).toHaveURL(/library\.html#captures$/);
  const cards = p.locator('.cards li');
  await expect(cards).toHaveCount(4);
  await expect(p.locator('.cards img')).toHaveCount(4);
  await p.getByRole('button', { name: /^All/ }).click();
  await expect(cards).toHaveCount(5);
  // Newest first.
  await expect(cards.first().locator('a')).toHaveAttribute('href', new RegExp(`recording\\.html\\?id=${recId}$`));
  await expect(cards.last().locator('a')).toHaveAttribute('href', new RegExp(`preview\\.html\\?id=${ids[0]}$`));

  // Saying no keeps it; saying yes deletes just that one.
  let answer = false;
  const asked: string[] = [];
  p.on('dialog', (d) => (asked.push(d.message()), void (answer ? d.accept() : d.dismiss())));
  await cards.last().getByRole('button', { name: /^Delete capture/ }).click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(cards).toHaveCount(5);
  answer = true;
  await cards.last().getByRole('button', { name: /^Delete capture/ }).click();
  await expect(cards).toHaveCount(4);
  expect((await stored(ext)).captures.sort()).toEqual(ids.slice(1).sort());

  // "Delete all captures" leaves the recording.
  await p.getByRole('button', { name: /^Captures/ }).click();
  await p.getByRole('button', { name: 'Delete all captures' }).click();
  await expect(p.getByText('Nothing saved yet')).toBeVisible();
  expect(asked.at(-1)).toContain('Delete all 3 items?');
  expect(await stored(ext)).toEqual({ captures: [], blobs: [], folders: [recId] });
  await p.getByRole('button', { name: /^All/ }).click();
  await p.getByRole('button', { name: 'Delete all', exact: true }).click();
  await expect(p.getByText('Nothing saved yet')).toBeVisible();
  expect(asked.at(-1)).toContain('Delete 1 item?');
  expect(await stored(ext)).toEqual({ captures: [], blobs: [], folders: [] });
  await expect(p.getByRole('button', { name: 'Delete all', exact: true })).toBeDisabled();
});

test('deleting everything leaves a running recording alone', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  await page.bringToFront();
  const recId = await record(ext, tabId);
  const p = await openLibrary(ext);
  const cards = p.locator('.cards li');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('recording…');
  await expect(cards.first().getByRole('button')).toHaveCount(0);
  p.on('dialog', (d) => void d.accept());
  await p.getByRole('button', { name: 'Delete all', exact: true }).click();
  await expect(cards).toHaveCount(1);
  expect((await stored(ext)).folders).toEqual([recId]);
  expect((await sw(ext, 'recControl', 'stop')).saved).toBe(true);
  // The list follows along without a reload.
  await expect(cards.first()).not.toContainText('recording…');
  await cards.first().getByRole('button', { name: /^Delete this recording/ }).click();
  await expect(cards).toHaveCount(0);
  expect(await stored(ext)).toEqual({ captures: [], blobs: [], folders: [] });
});

test('long lists are shown a part at a time', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  await ext.sw.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const r = indexedDB.open('localcapture');
      r.onsuccess = () => done(r.result);
    });
    const tx = db.transaction('captures', 'readwrite');
    const s = tx.objectStore('captures');
    const req = s.get(id);
    req.onsuccess = () => {
      for (let i = 1; i < 60; i++) s.put({ ...req.result, id: `${id}x${i}`, createdAt: req.result.createdAt - i, title: `Copy ${i}` });
    };
    await new Promise((done) => (tx.oncomplete = done));
    db.close();
  }, cap.id!);
  const p = await openLibrary(ext, '#captures');
  await expect(p.locator('.cards li')).toHaveCount(48);
  await p.getByRole('button', { name: 'Show more' }).click();
  await expect(p.locator('.cards li')).toHaveCount(60);
  await expect(p.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(p.locator('.cards li').last()).toContainText('Copy 59');
});

test('the privacy note is shown once, in the menu or on the first result page', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await ext.sw.evaluate(() => chrome.storage.local.remove('privacySeen'));
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  const note = (p: Page) => p.getByRole('region', { name: 'Your captures stay on this computer' });

  const popup = await ext.context.newPage();
  await popup.setViewportSize({ width: 340, height: 600 });
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${tabId}`);
  await expect(note(popup)).toContainText('never sent to us or anyone else');
  await expect(note(popup).getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', 'https://hushshot.app/privacy.html');
  // Resting on the link contacts nothing (the harness checks every connection); only clicking it opens the website.
  await note(popup).getByRole('link', { name: 'Privacy policy' }).hover();
  await popup.waitForTimeout(1500);
  // It doesn't get in the way, and the tips wait for their turn.
  await expect(popup.getByRole('button', { name: /Capture full page/ })).toBeEnabled();
  await expect(popup.locator('.tips')).toHaveCount(0);

  const result = await ext.context.newPage();
  await result.goto(`chrome-extension://${ext.extId}/preview.html?id=${cap.id}`);
  await expect(note(result)).toBeVisible();
  await note(result).getByRole('button', { name: 'Got it' }).click();
  // Closed in one place, gone in the other, and for good.
  await expect(note(result)).toHaveCount(0);
  await expect(note(popup)).toHaveCount(0);
  await expect(popup.locator('.tips')).toBeVisible();
  await popup.reload();
  await expect(popup.locator('.tips')).toBeVisible();
  await expect(note(popup)).toHaveCount(0);
});
