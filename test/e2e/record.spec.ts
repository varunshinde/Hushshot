import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, unpackedExtensionId, type Ext } from './harness';

/** Phase 3: tab recording, pause/resume, discard, crash recovery and the recording page. */
test.setTimeout(180_000);

const sw = <T>(ext: Ext, fn: string, ...args: unknown[]) =>
  ext.sw.evaluate(([f, a]) => (globalThis as any).__lcTest[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function openRecording(ext: Ext, id: string): Promise<{ page: Page; duration: number; width: number }> {
  const page = await ext.context.newPage();
  await page.goto(`chrome-extension://${ext.extId}/recording.html?id=${id}`);
  const video = page.locator('video');
  await video.waitFor();
  const info = await video.evaluate(
    (v: HTMLVideoElement) =>
      new Promise<{ duration: number; width: number }>((resolve, reject) => {
        const done = () => resolve({ duration: v.duration, width: v.videoWidth });
        if (v.readyState >= 1) done();
        v.addEventListener('loadedmetadata', done, { once: true });
        v.addEventListener('error', () => reject(new Error(`video error ${v.error?.code}`)), { once: true });
      }),
  );
  return { page, ...info };
}

test('the test browser lets this extension capture tabs (allowlisted id)', async ({ ext }) => {
  expect(ext.extId).toBe(unpackedExtensionId(resolve(process.env.E2E_EXT_PATH ?? resolve(import.meta.dirname, '../../dist/chrome-mv3-e2e'))));
});

test('records a test pattern with pause and resume; the file has the right length and plays', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(2600);
  await sw(ext, 'recControl', 'pause');
  expect((await sw<any>(ext, 'recState')).phase).toBe('paused');
  await settle(1500); // paused time is not recorded
  await sw(ext, 'recControl', 'resume');
  await settle(1600);
  const r = await sw<{ id: string; saved: boolean }>(ext, 'recControl', 'stop');
  expect(r).toEqual({ id, saved: true });
  expect(await sw(ext, 'recState')).toBeNull();

  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.status).toBe('done');
  expect(meta.durationMs).toBeGreaterThan(3600);
  expect(meta.durationMs).toBeLessThan(5200); // ~4.2 s recorded, the 1.5 s pause excluded
  expect(meta.chunks).toBeGreaterThanOrEqual(3);

  const { page, duration, width } = await openRecording(ext, id);
  expect(width).toBe(640);
  expect(duration).toBeGreaterThan(3.4);
  expect(duration).toBeLessThan(5.4);
  await expect(page.getByRole('button', { name: /Download WebM/ })).toBeEnabled();
  // Playing works: time moves forward.
  await page.locator('video').evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.3);
});

test('mixes in the microphone (fake device) when Mic is on', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordMic: true, recordTabAudio: true, recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(2200);
  expect((await sw<{ saved: boolean }>(ext, 'recControl', 'stop')).saved).toBe(true);
  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.mic).toBe(true);
  expect(meta.mime).toBe('video/webm');
  const { duration } = await openRecording(ext, id);
  expect(duration).toBeGreaterThan(1.5);
  await sw(ext, 'saveSettings', { recordMic: false });
});

// Chrome only hands out a tab's stream after a real click on the extension (or its
// shortcut). Automated browsers can't provide that, so set REAL_TABCAPTURE=1 when
// running with a person clicking, or check by hand: see the Milestone 1 notes.
test('records a real tab through tabCapture', async ({ ext }) => {
  test.skip(!process.env.REAL_TABCAPTURE, 'needs a real user click on the toolbar icon');
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false, recordQuality: '720p' });
  const { id } = await sw<{ id: string }>(ext, 'recStartTab', tabId);
  await settle(2500);
  expect((await sw<{ saved: boolean }>(ext, 'recControl', 'stop')).saved).toBe(true);
  const { width } = await openRecording(ext, id);
  expect(width).toBeGreaterThan(0);
});

test('discarding deletes the recording', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(1500);
  expect(await sw(ext, 'recControl', 'discard')).toEqual({ id, saved: false });
  expect((await sw<any[]>(ext, 'recList')).some((m) => m.id === id)).toBe(false);
});

test('a recording cut off by a crash is recovered with what was saved', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(3200);
  // Kill the recorder the hard way: the offscreen document goes, nothing is finalised.
  await ext.sw.evaluate(() => chrome.offscreen.closeDocument());
  const recovered = await sw<string[]>(ext, 'recRecover');
  expect(recovered).toContain(id);
  expect(await sw(ext, 'recState')).toBeNull();
  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.status).toBe('recovered');
  expect(meta.chunks).toBeGreaterThanOrEqual(2);
  const { page, duration } = await openRecording(ext, id);
  expect(duration).toBeGreaterThan(1.5);
  await expect(page.getByText(/was cut off/)).toBeVisible();
});

test('the popup offers Record, shows live controls while recording, and nothing touches the network', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await (await ext.hooks()).evaluate(() => chrome.storage.local.set({ tipsSeen: true }));
  const popup = await ext.context.newPage();
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${tabId}`);
  await expect(popup.getByRole('button', { name: /Record this tab/ })).toBeVisible();
  await sw(ext, 'saveSettings', { recordCountdown: false });
  await sw(ext, 'recStart', tabId);
  const live = popup.getByRole('region', { name: 'Recording' });
  await expect(live).toBeVisible();
  await expect(live.getByRole('timer')).toContainText(/Recording 0:0[1-9]/, { timeout: 8000 });
  await live.getByRole('button', { name: 'Pause' }).click();
  await expect(live.getByRole('timer')).toContainText('Paused');
  await live.getByRole('button', { name: 'Resume' }).click();
  await expect(live.getByRole('timer')).toContainText('Recording ');
  await sw(ext, 'recControl', 'stop');
  await expect(popup.getByRole('button', { name: /Record this tab/ })).toBeVisible();
  expect(ext.monitor.foreign()).toEqual([]);
});

test('opening the popup while a recording starts does not mistake it for a crashed one', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordCountdown: false });
  // The popup asks the background to recover interrupted recordings as it opens.
  const [{ id }, recovered] = await Promise.all([sw<{ id: string }>(ext, 'recStart', tabId), sw<string[]>(ext, 'recRecover')]);
  expect(recovered).not.toContain(id);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  expect(await sw<string[]>(ext, 'recRecover')).toEqual([]);
  await settle(1200);
  expect((await sw<{ saved: boolean }>(ext, 'recControl', 'stop')).saved).toBe(true);
});

// ---- floating controls in the recorded tab ----
const bar = (page: Page) => page.locator('hushshot-recbar').locator('.bar');

test('the floating bar shows the timer and pauses, resumes and stops the recording', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  await page.bringToFront();
  await sw(ext, 'saveSettings', { recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByRole('timer')).toHaveText(/0:0[1-9]/, { timeout: 8000 });
  await bar(page).getByRole('button', { name: 'Pause' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('paused');
  await bar(page).getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await bar(page).getByRole('button', { name: 'Stop and save' }).click();
  await expect.poll(async () => sw(ext, 'recState')).toBeNull();
  await expect(page.locator('hushshot-recbar')).toHaveCount(0);
  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.status).toBe('done');
});

test('Discard on the bar needs a second click; clicks faked by the page and other tabs are ignored', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  await page.bringToFront();
  await sw(ext, 'saveSettings', { recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect(bar(page)).toBeVisible();
  // A script on the page clicking the button does nothing.
  await page.evaluate(() => (document.querySelector('hushshot-recbar')!.shadowRoot!.querySelector('.stop') as HTMLButtonElement).click());
  // Another tab's content script can't control it either.
  const other = await ext.open('private.html');
  const refused = await ext.sw.evaluate(async (t) => {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: t },
      func: () => chrome.runtime.sendMessage({ target: 'background', type: 'content-rec', action: 'discard' }),
    });
    return r.result as { ok: boolean };
  }, other.tabId);
  expect(refused.ok).toBe(false);
  await settle(800);
  expect((await sw<any>(ext, 'recState'))?.phase).toBe('recording');

  await page.bringToFront();
  const discard = bar(page).getByRole('button', { name: 'Discard' });
  await discard.click();
  await expect(discard).toContainText('Discard?');
  expect((await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await discard.click();
  await expect.poll(async () => sw(ext, 'recState')).toBeNull();
  expect((await sw<any[]>(ext, 'recList')).some((m) => m.id === id)).toBe(false);
});

test('Pop out moves the controls into an always-on-top window, off the page', async ({ ext }) => {
  const { page, tabId } = await ext.open('demo.html');
  await page.bringToFront();
  await sw(ext, 'saveSettings', { recordCountdown: false });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect(bar(page)).toBeVisible();
  const [pip] = await Promise.all([ext.context.waitForEvent('page'), bar(page).getByRole('button', { name: /Pop out/ }).click()]);
  await expect(page.locator('hushshot-recbar')).toBeHidden();
  const stop = pip.getByRole('button', { name: 'Stop and save' });
  await expect(stop).toBeVisible();
  await expect(pip.getByRole('timer')).toHaveText(/0:0[1-9]/, { timeout: 8000 });
  await stop.click();
  await expect.poll(async () => sw(ext, 'recState')).toBeNull();
  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.status).toBe('done');
});
