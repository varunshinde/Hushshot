import type { Page } from '@playwright/test';
import { expect, test, type Ext } from './harness';

const DAY = 86_400_000;
const STORE = 'https://chromewebstore.google.com/detail/hushshot/hhefohbdbmjblbchbpnpldebgklbgfle/reviews';
const HELP = 'https://hushshot.app/help.html#report';

/** A regular user, one save away from being asked. */
const almost = () => ({ first: Date.now() - 10 * DAY, saves: 4, days: ['2020-01-01', '2020-01-02'], asks: 0 });
const setState = (ext: Ext, review: object) => ext.sw.evaluate((r) => chrome.storage.local.set({ review: r }), review);
const getState = (ext: Ext) => ext.sw.evaluate(async () => (await chrome.storage.local.get('review')).review as any);

/** Open an extension page that notes which address it would open, instead of opening it. */
async function openPage(ext: Ext, path: string): Promise<Page> {
  const p = await ext.context.newPage();
  await p.goto(`chrome-extension://${ext.extId}/${path}`);
  await p.evaluate(() => {
    (globalThis as any).__opened = [];
    chrome.tabs.create = ((o: { url: string }) => ((globalThis as any).__opened.push(o.url), Promise.resolve({}))) as any;
  });
  return p;
}
const opened = (p: Page) => p.evaluate(() => (globalThis as any).__opened as string[]);
const prompt = (p: Page) => p.getByRole('dialog', { name: 'How do you like Hushshot?' });
const WAIT = 3000; // longer than the pop-up's delay

async function result(ext: Ext): Promise<Page> {
  const { tabId } = await ext.open('demo.html');
  const cap = await ext.capture(tabId, { mode: 'visible', settings: { quality: 1, ocrMode: 'demand' } });
  expect(cap.ok, cap.error).toBe(true);
  const p = await openPage(ext, `preview.html?id=${cap.id}`);
  await p.locator('.canvas').waitFor();
  await p.bringToFront();
  return p;
}
const save = async (p: Page) => {
  const d = p.getByRole('button', { name: /^Download PNG/ }).first();
  await expect(d).toBeEnabled();
  await d.click();
  await expect(p.locator('.toast')).toContainText('Saved');
};

test('five stars open the store’s review page, and it never asks again', async ({ ext }) => {
  await setState(ext, almost());
  const p = await result(ext);
  await expect(prompt(p)).toHaveCount(0);
  await save(p);
  await expect(prompt(p)).toBeVisible();
  // Keys meant for the page behind do nothing, and no star is chosen by accident.
  await p.keyboard.press('c');
  await p.keyboard.press('Enter');
  await expect(p.locator('.crop-bar')).toHaveCount(0);
  expect(await opened(p)).toEqual([]);
  await prompt(p).getByRole('button', { name: '5 stars' }).hover();
  await expect(p.locator('.stars svg.on')).toHaveCount(5);
  await prompt(p).getByRole('button', { name: '5 stars' }).click();
  expect(await opened(p)).toEqual([STORE]);
  await expect(p.locator('dialog')).toHaveCount(0);
  await expect.poll(async () => (await getState(ext)).done).toBe(true);
  await save(p);
  await p.waitForTimeout(WAIT);
  await expect(p.locator('dialog')).toHaveCount(0);
});

test('a low rating offers help and the same store page', async ({ ext }) => {
  await setState(ext, almost());
  const p = await result(ext);
  await save(p);
  await prompt(p).getByRole('button', { name: '2 stars' }).click();
  const low = p.getByRole('dialog', { name: 'Sorry Hushshot let you down' });
  await expect(low.getByRole('button', { name: 'Rate on the Chrome Web Store' })).toBeVisible();
  expect(await opened(p)).toEqual([]);
  await low.getByRole('button', { name: 'Report a problem' }).click();
  expect(await opened(p)).toEqual([HELP]);
  await expect(p.locator('dialog')).toHaveCount(0);
});

test('"Not now" and Escape close it, and it waits before asking again', async ({ ext }) => {
  await setState(ext, almost());
  const p = await result(ext);
  await save(p);
  await prompt(p).getByRole('button', { name: 'Not now' }).click();
  await expect(p.locator('dialog')).toHaveCount(0);
  expect(await getState(ext)).toMatchObject({ asks: 1 });
  await save(p);
  await p.waitForTimeout(WAIT);
  await expect(p.locator('dialog')).toHaveCount(0);
  await setState(ext, { ...almost(), asks: 1, lastAsk: Date.now() - 91 * DAY });
  await save(p);
  await expect(prompt(p)).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.locator('dialog')).toHaveCount(0);
  expect(await getState(ext)).toMatchObject({ asks: 2 });
});

test('it stays away from new users, recent errors and unfinished work', async ({ ext }) => {
  const p = await result(ext);
  // A new user: the first save only starts the count.
  await save(p);
  await p.waitForTimeout(WAIT);
  await expect(p.locator('dialog')).toHaveCount(0);
  expect(await getState(ext)).toMatchObject({ saves: 1, asks: 0 });
  await setState(ext, { ...almost(), lastError: Date.now() - DAY });
  await save(p);
  await p.waitForTimeout(WAIT);
  await expect(p.locator('dialog')).toHaveCount(0);
  // Cropping when it would have appeared: not asked, and the turn isn't used up.
  await setState(ext, almost());
  await save(p);
  await p.keyboard.press('c');
  await expect(p.locator('.crop-bar')).toBeVisible();
  await p.waitForTimeout(WAIT);
  await expect(p.locator('dialog')).toHaveCount(0);
  expect(await getState(ext)).toMatchObject({ asks: 0 });
  // A failed capture is remembered.
  await setState(ext, almost());
  await openPage(ext, 'preview.html?error=failed&message=Oops');
  await expect.poll(async () => typeof (await getState(ext)).lastError).toBe('number');
});

test('Settings can open the store page and the help page', async ({ ext }) => {
  const p = await openPage(ext, 'options.html');
  await p.getByRole('button', { name: 'Get help' }).click();
  await p.getByRole('button', { name: 'Rate', exact: true }).click();
  expect(await opened(p)).toEqual([HELP, STORE]);
  await expect.poll(async () => (await getState(ext))?.done).toBe(true);
});

test('it also asks after a recording is saved', async ({ ext }) => {
  const hook = (fn: string, ...args: unknown[]) => ext.sw.evaluate(([f, a]) => (globalThis as any).__lcTest[f as string](...(a as unknown[])), [fn, args] as const) as Promise<any>;
  const { tabId } = await ext.open('demo.html');
  await hook('saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false });
  const { id } = await hook('recStart', tabId);
  await expect.poll(async () => (await hook('recState'))?.phase).toBe('recording');
  await new Promise((r) => setTimeout(r, 2000));
  expect((await hook('recControl', 'stop')).saved).toBe(true);
  await setState(ext, almost());
  const p = await openPage(ext, `recording.html?id=${id}`);
  await p.bringToFront();
  await p.locator('video').waitFor();
  await p.getByRole('button', { name: /^Download/ }).first().click();
  await expect(prompt(p)).toBeVisible();
  await prompt(p).getByRole('button', { name: '4 stars' }).click();
  expect(await opened(p)).toEqual([STORE]);
  await expect(p.locator('dialog')).toHaveCount(0);
});
