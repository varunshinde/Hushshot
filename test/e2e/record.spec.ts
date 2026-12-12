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
  // MP4 by default: it plays everywhere.
  expect(meta.mime).toBe('video/mp4');
  await expect(page.getByRole('button', { name: /Download MP4/ })).toBeEnabled();
  // Playing works: time moves forward.
  await page.locator('video').evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.3);
});

test('a WebM recording downloads as MP4: converted on this computer, with sound, once', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await sw(ext, 'saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false, recordFile: 'webm' });
  const { id } = await sw<{ id: string }>(ext, 'recStart', tabId);
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(3500);
  expect((await sw<{ saved: boolean }>(ext, 'recControl', 'stop')).saved).toBe(true);
  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === id);
  expect(meta.mime).toBe('video/webm');

  const { page, duration: webmDuration } = await openRecording(ext, id);
  await expect(page.getByRole('button', { name: 'WebM' })).toBeEnabled();
  await page.getByRole('button', { name: /Download MP4/ }).click();
  await expect(page.getByText('Saved to your Downloads folder as MP4.')).toBeVisible({ timeout: 60_000 });

  // The kept copy: an MP4 with H.264 video and AAC sound that a video element plays at the same length and size.
  const mp4 = await page.evaluate(async (rid) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('recordings')).getDirectoryHandle(rid);
    const file = await (await dir.getFileHandle('converted.mp4')).getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096))) + new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 65536)));
    const names: string[] = [];
    for await (const [n] of dir as unknown as AsyncIterable<[string]>) names.push(n);
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(file);
    await new Promise((ok, bad) => {
      v.onloadedmetadata = ok;
      v.onerror = () => bad(new Error(`video error ${v.error?.code}`));
    });
    return { size: file.size, ftyp: text.slice(4, 8), avc: text.includes('avc1'), aac: text.includes('mp4a'), duration: v.duration, width: v.videoWidth, height: v.videoHeight, names };
  }, id);
  expect(mp4.ftyp).toBe('ftyp');
  expect(mp4.avc).toBe(true);
  expect(mp4.aac).toBe(true);
  expect(mp4.width).toBe(640);
  expect(mp4.height).toBe(360);
  expect(Math.abs(mp4.duration - webmDuration)).toBeLessThan(0.5);
  expect(mp4.names).not.toContain('converting.tmp');

  // The download is that MP4.
  const dl = await ext.sw.evaluate(async () => (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }))[0]);
  // (Playwright saves downloads under random names, so check the type and who made it.)
  expect(dl.mime).toBe('video/mp4');
  expect(dl.byExtensionName).toMatch(/^Hushshot/);
  await expect.poll(async () => (await ext.sw.evaluate(async (i) => (await chrome.downloads.search({ id: i }))[0].state, dl.id))).toBe('complete');
  expect(dl.fileSize || (await ext.sw.evaluate(async (i) => (await chrome.downloads.search({ id: i }))[0].fileSize, dl.id))).toBe(mp4.size);

  // A second download reuses the copy: no "Making MP4…" again.
  await page.getByRole('button', { name: /Download MP4/ }).click();
  await expect(page.getByText('Saved to your Downloads folder as MP4.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Making MP4/ })).toHaveCount(0);

  // Deleting the recording deletes the copy too.
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: /Delete/ }).click();
  const left = await ext.sw.evaluate(async (rid) => {
    const root = await navigator.storage.getDirectory();
    try {
      await (await root.getDirectoryHandle('recordings')).getDirectoryHandle(rid);
      return true;
    } catch {
      return false;
    }
  }, id);
  expect(left).toBe(false);
  await sw(ext, 'saveSettings', { recordFile: 'mp4' });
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
  expect(meta.mime).toBe('video/mp4');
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

// ---- a window or the whole screen, recorded in the recorder window ----

async function openRecorder(ext: Ext): Promise<Page> {
  const page = await ext.context.newPage();
  // ?test=1 (E2E builds only) records a test pattern in place of Chrome's window/screen picker.
  await page.goto(`chrome-extension://${ext.extId}/screenrec.html?test=1`);
  return page;
}

test('records a window in the recorder window: pause, resume, stop; the window closes and the result is saved', async ({ ext }) => {
  await sw(ext, 'saveSettings', { recordMic: false, recordTabAudio: true, recordCountdown: false });
  const rec = await openRecorder(ext);
  await rec.getByRole('button', { name: 'Choose what to record' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  const state = await sw<any>(ext, 'recState');
  expect(state.host).toBe('window');
  await expect(rec.getByRole('timer')).toHaveText(/0:0[1-9]/, { timeout: 8000 });
  await settle(1200);
  await rec.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('paused');
  await settle(1200);
  await rec.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(1200);
  const closed = rec.waitForEvent('close');
  const r = await sw<{ id: string; saved: boolean }>(ext, 'recControl', 'stop');
  expect(r.saved).toBe(true);
  await closed; // the recorder window goes away by itself
  expect(await sw(ext, 'recState')).toBeNull();

  const [meta] = (await sw<any[]>(ext, 'recList')).filter((m) => m.id === r.id);
  expect(meta.status).toBe('done');
  expect(meta.source).toBe('window');
  expect(meta.title).toBe('Window recording');
  expect(meta.durationMs).toBeGreaterThan(2500);
  const { page, duration } = await openRecording(ext, r.id);
  expect(duration).toBeGreaterThan(2);
  await expect(page.locator('.meta')).toContainText('Window');
  await expect(page.locator('.meta')).toContainText('Sound');
  await expect(page.locator('.meta')).not.toContainText('Tab sound');
});

test('Stop and Discard in the recorder window; a second recording is refused while one runs', async ({ ext }) => {
  await sw(ext, 'saveSettings', { recordMic: false, recordCountdown: false });
  const rec = await openRecorder(ext);
  await rec.getByRole('button', { name: 'Choose what to record' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  const { id } = await sw<any>(ext, 'recState');
  // Only one recording at a time, whichever kind.
  const { tabId } = await ext.open('demo.html');
  await expect(sw(ext, 'recStart', tabId)).rejects.toThrow(/already running/);
  await settle(1200);
  await rec.getByRole('button', { name: 'Discard' }).click();
  await expect(rec.getByRole('button', { name: 'Discard?' })).toBeVisible();
  const closed = rec.waitForEvent('close');
  await rec.getByRole('button', { name: 'Discard?' }).click();
  await closed;
  expect(await sw(ext, 'recState')).toBeNull();
  expect((await sw<any[]>(ext, 'recList')).some((m) => m.id === id)).toBe(false);

  // Stop from the window itself opens the result.
  const rec2 = await openRecorder(ext);
  await rec2.getByRole('button', { name: 'Choose what to record' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  await settle(1500);
  const result = ext.context.waitForEvent('page', (p) => p.url().includes('/recording.html?id='));
  await rec2.getByRole('button', { name: 'Stop' }).click();
  await expect((await result).locator('video')).toBeVisible();
});

test('closing the recorder window mid-recording keeps what was saved', async ({ ext }) => {
  await sw(ext, 'saveSettings', { recordMic: false, recordCountdown: false });
  const rec = await openRecorder(ext);
  await rec.getByRole('button', { name: 'Choose what to record' }).click();
  await expect.poll(async () => (await sw<any>(ext, 'recState'))?.phase).toBe('recording');
  const { id } = await sw<any>(ext, 'recState');
  await settle(3200);
  const result = ext.context.waitForEvent('page', (p) => p.url().includes(`/recording.html?id=${id}`));
  await rec.close();
  await result;
  await expect.poll(async () => (await sw<any[]>(ext, 'recList')).find((m) => m.id === id)?.status).toBe('recovered');
  expect(await sw(ext, 'recState')).toBeNull();
});

test('the popup opens the recorder window; the window asks before recording anything', async ({ ext }) => {
  const { tabId } = await ext.open('demo.html');
  await (await ext.hooks()).evaluate(() => chrome.storage.local.set({ tipsSeen: true }));
  const popup = await ext.context.newPage();
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${tabId}`);
  const opened = ext.context.waitForEvent('page', (p) => p.url().includes('/screenrec.html'));
  await popup.getByRole('button', { name: /Window or screen/ }).click();
  const rec = await opened;
  await expect(rec.getByRole('heading', { name: /Record a window or your screen/ })).toBeVisible();
  await expect(rec.getByRole('button', { name: 'Choose what to record' })).toBeEnabled();
  expect(await sw(ext, 'recState')).toBeNull();
  expect(ext.monitor.foreign()).toEqual([]);
});

test("the recorder window grows to fit Chrome's share dialog, opens it on Window, and shrinks back if it's closed", async ({ ext }) => {
  // In a small window Chrome's dialog has no room for its list, so nothing can be picked and Share stays greyed out.
  await (await ext.hooks()).evaluate(() => chrome.storage.local.set({ tipsSeen: true }));
  await sw(ext, 'saveSettings', { recordMic: false, recordCountdown: false });
  const { tabId } = await ext.open('demo.html');
  const popup = await ext.context.newPage();
  await popup.goto(`chrome-extension://${ext.extId}/popup.html?tab=${tabId}`);
  const opened = ext.context.waitForEvent('page', (p) => p.url().includes('/screenrec.html'));
  await popup.getByRole('button', { name: /Window or screen/ }).click();
  const rec = await opened;
  await rec.getByRole('button', { name: 'Choose what to record' }).waitFor();
  const size = () =>
    ext.sw.evaluate(async () => {
      const [t] = await chrome.tabs.query({ url: chrome.runtime.getURL('/screenrec.html') });
      const w = await chrome.windows.get(t.windowId);
      return `${w.type} ${w.width}x${w.height}`;
    });
  // Stand in for Chrome's dialog: note what was asked for, and close it when told to.
  await rec.evaluate(() => {
    const w = window as any;
    navigator.mediaDevices.getDisplayMedia = (opts?: DisplayMediaStreamOptions) => {
      w.__asked = opts;
      return new Promise((_, reject) => (w.__closePicker = () => reject(new DOMException('Permission denied', 'NotAllowedError'))));
    };
  });
  await rec.getByRole('button', { name: 'Choose what to record' }).click();
  await expect.poll(() => rec.evaluate(() => !!(window as any).__asked)).toBe(true);
  expect(await size()).toBe('popup 760x720');
  expect(await rec.evaluate(() => ((window as any).__asked.video as MediaTrackConstraints).displaySurface)).toBe('window');
  await rec.evaluate(() => (window as any).__closePicker());
  await expect(rec.getByRole('button', { name: 'Choose what to record' })).toBeEnabled();
  await expect.poll(size).toBe('popup 380x300');
  await expect(rec.getByRole('alert')).toHaveCount(0);
  expect(await sw(ext, 'recState')).toBeNull();
});
