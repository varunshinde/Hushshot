import { restrictionReason } from '../lib/capture/restricted';
import type { RecAction } from '../lib/messages';
import { loadSettings } from '../lib/settings';
import { newId } from '../lib/storage/db';
import { recordCaps, toggleDraw } from '../record/edition';
import { deleteRecording, listRecordings, updateRecording } from '../record/store';
import { sendToOffscreen } from './offscreen';

/**
 * Screen recording controller. The recorder itself runs in the offscreen
 * document (a tab) or in the small recorder window (a window or the screen);
 * this keeps the state (in session storage, so it survives the
 * service worker sleeping), shows the countdown and timer on the toolbar
 * icon, and opens the result when a recording ends.
 */

export interface RecState {
  id: string;
  tabId: number;
  phase: 'starting' | 'countdown' | 'recording' | 'paused';
  elapsedMs: number;
  /** When this phase began (ms since epoch); a start that hangs is given up after a while. */
  since?: number;
  /** Where the recorder runs: the offscreen document (tab) or the recorder window (window/screen). */
  host?: 'offscreen' | 'window';
  windowId?: number;
}

const KEY = 'recording';
const RED = '#d93025';

export async function getRecState(): Promise<RecState | null> {
  return ((await chrome.storage.session.get(KEY))[KEY] as RecState | undefined) ?? null;
}
const setRecState = (s: RecState | null) => (s ? chrome.storage.session.set({ [KEY]: s }) : chrome.storage.session.remove(KEY));

function badge(text: string, color = RED) {
  chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  chrome.action.setBadgeText({ text }).catch(() => {});
}

export const fmtElapsed = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}` : `${m}:${sec}`;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function offscreenAlive(): Promise<boolean> {
  const url = chrome.runtime.getURL('/offscreen.html');
  const ctx = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  return ctx.length > 0;
}

async function hostAlive(state: RecState): Promise<boolean> {
  if (state.host !== 'window') return offscreenAlive();
  try {
    await chrome.tabs.get(state.tabId);
    return true;
  } catch {
    return false;
  }
}

/** Send a request to wherever the recorder runs, and return its answer. */
async function toHost<T>(state: RecState, msg: { type: 'rec-go' } | { type: 'rec-control'; action: RecAction }): Promise<T> {
  if (state.host !== 'window') return sendToOffscreen<T>(msg);
  const reply = (await chrome.runtime.sendMessage({ ...msg, target: 'screenrec', id: state.id })) as { ok: boolean; value?: T; error?: string } | undefined;
  if (!reply) throw new Error('The recorder window did not answer.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as T;
}

/**
 * Recordings left in "recording" state with no recorder running were cut off
 * (crash, browser closed). Their saved chunks are kept and marked recovered.
 */
export async function recoverInterrupted(): Promise<string[]> {
  const state = await getRecState();
  // A recording that is starting has no recorder page yet; give it time before calling it lost.
  const starting = state && (state.phase === 'starting' || state.phase === 'countdown') && Date.now() - (state.since ?? 0) < 30_000;
  if (state && (starting || (await hostAlive(state)))) return [];
  if (state) {
    await setRecState(null);
    badge('');
  }
  const stuck = (await listRecordings(200)).filter((r) => r.status === 'recording');
  for (const r of stuck) {
    if (r.chunks > 0) await updateRecording(r.id, { status: 'recovered' });
    else await deleteRecording(r.id);
  }
  return stuck.filter((r) => r.chunks > 0).map((r) => r.id);
}

async function ensureIdle() {
  const state = await getRecState();
  if (!state) return;
  if (await hostAlive(state)) throw new Error('A recording is already running. Stop it first.');
  await recoverInterrupted();
}

export async function startRecording(tabId: number, opts: { test?: boolean } = {}): Promise<{ id: string }> {
  await ensureIdle();
  const tab = await chrome.tabs.get(tabId);
  if (restrictionReason(tab.url, await chrome.extension.isAllowedFileSchemeAccess())) {
    throw new Error("Chrome doesn't let extensions record this page (like chrome:// pages or the Web Store). Switch to a regular web page and try again.");
  }
  const settings = await loadSettings();
  const test = !!opts.test && import.meta.env.MODE === 'e2e';
  // The tab's real pixel size, so the recording is as sharp as the screen.
  let viewport: { w: number; h: number; dpr: number } | undefined;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }) });
    viewport = r?.result as typeof viewport;
  } catch {
    /* not scriptable: record at Chrome's default size */
  }
  // Must be called right after the user clicked Record (or pressed the shortcut).
  const streamId = test ? '' : await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  const id = newId();
  await setRecState({ id, tabId, phase: 'starting', elapsedMs: 0, since: Date.now() });
  try {
    await sendToOffscreen({ type: 'rec-prepare', id, streamId, title: tab.title ?? '', url: tab.url ?? '', settings, test, viewport, caps: await recordCaps() });
  } catch (e) {
    await setRecState(null);
    badge('');
    throw e;
  }
  void runCountdown(id, settings.recordCountdown && !test);
  return { id };
}

async function runCountdown(id: string, countdown: boolean) {
  const state = await getRecState();
  if (!state || state.id !== id) return;
  if (countdown) {
    await setRecState({ ...state, phase: 'countdown', since: Date.now() });
    for (const n of ['3', '2', '1']) {
      badge(n);
      await wait(1000);
      if ((await getRecState())?.id !== id) return; // discarded during the countdown
    }
  }
  await toHost(state, { type: 'rec-go' });
  await setRecState({ ...state, phase: 'recording', elapsedMs: 0 });
  badge('0:00');
  if (state.host !== 'window') await showBar(state.tabId);
}

// ---- window or full-screen recording: the recorder runs in a small window ----

/** Open the recorder window; the user picks a window or the screen there. */
export async function startScreenRecording(): Promise<void> {
  await ensureIdle();
  const w = await chrome.windows.create({ url: chrome.runtime.getURL('/screenrec.html'), type: 'popup', width: 380, height: 300, focused: true });
  if (!w?.id) throw new Error("Couldn't open the recorder window.");
}

/** The recorder window has a stream and is about to set up: remember it before anything is saved. */
export async function windowStarting(id: string, sender: chrome.runtime.MessageSender) {
  const page = chrome.runtime.getURL('/screenrec.html');
  if (!sender.tab?.id || sender.tab.windowId === undefined || !sender.url?.startsWith(page)) throw new Error('Not the recorder window.');
  await ensureIdle();
  await setRecState({ id, tabId: sender.tab.id, phase: 'starting', elapsedMs: 0, since: Date.now(), host: 'window', windowId: sender.tab.windowId });
}

/** The recorder window is ready: count down, then start. */
export async function windowReady(id: string, countdown: boolean) {
  void runCountdown(id, countdown);
}

/** Setting up in the recorder window failed (picker cancelled, no permission). */
export async function windowFailed(id: string) {
  const state = await getRecState();
  if (state?.id === id) await setRecState(null);
  badge('');
}

/** The recorder window was closed while recording: keep what was saved. */
export async function onRecorderClosed(tabId: number) {
  const state = await getRecState();
  if (state?.host !== 'window' || state.tabId !== tabId) return;
  await setRecState(null);
  badge('');
  const ids = await recoverInterrupted();
  if (ids.includes(state.id)) await chrome.tabs.create({ url: chrome.runtime.getURL(`/recording.html?id=${state.id}`) });
}

/** The floating controls in the recorded tab. Fails quietly where the page can't be scripted. */
async function showBar(tabId: number) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['/recbar.js'] }).catch(() => {});
  // Pro: a Draw button on the bar.
  if ((await recordCaps()).draw) void toBar(tabId, { type: 'caps', draw: true });
}
const toBar = (tabId: number, msg: Record<string, unknown>) => chrome.tabs.sendMessage(tabId, { target: 'recbar', ...msg }).catch(() => {});

/** The page in the recorded tab changed: bring the controls back (if Chrome still lets us). */
export async function onTabUpdated(tabId: number) {
  const state = await getRecState();
  if (state?.host !== 'window' && state?.tabId === tabId && (state.phase === 'recording' || state.phase === 'paused')) {
    await showBar(tabId);
    void toBar(tabId, { type: 'tick', elapsedMs: state.elapsedMs, paused: state.phase === 'paused' });
  }
}

export async function onTick(id: string, elapsedMs: number, paused: boolean) {
  const state = await getRecState();
  if (!state || state.id !== id) return;
  await setRecState({ ...state, phase: paused ? 'paused' : 'recording', elapsedMs });
  badge(paused ? 'II' : fmtElapsed(elapsedMs), paused ? '#5f6368' : RED);
  if (state.host !== 'window') void toBar(state.tabId, { type: 'tick', elapsedMs, paused });
}

async function finish(id: string, saved: boolean, openResult: boolean) {
  const state = await getRecState();
  if (state?.id === id) {
    if (state.host !== 'window') void toBar(state.tabId, { type: 'end' });
    await setRecState(null);
    if (state.host === 'window') void chrome.tabs.remove(state.tabId).catch(() => {});
  }
  badge('');
  if (saved && openResult) await chrome.tabs.create({ url: chrome.runtime.getURL(`/recording.html?id=${id}`) });
}

export async function controlRecording(action: RecAction, openResult = true): Promise<{ id?: string; saved?: boolean; elapsedMs?: number }> {
  const state = await getRecState();
  if (!state) throw new Error('Nothing is being recorded.');
  if (action === 'pause' || action === 'resume') {
    const elapsedMs = await toHost<number>(state, { type: 'rec-control', action });
    await onTick(state.id, elapsedMs, action === 'pause');
    return { elapsedMs };
  }
  const r = await toHost<{ id: string; saved: boolean }>(state, { type: 'rec-control', action });
  await finish(r.id, r.saved, openResult && action === 'stop');
  return r;
}

/** The recorder stopped by itself: the tab closed, the time limit was reached, or an error. */
export async function onEnded(id: string, reason: string, saved: boolean, error?: string) {
  await finish(id, saved, true);
  if (error) console.error(`Recording ended (${reason}): ${error}`);
}

/** A button on the floating bar. Only the tab being recorded may control the recording. */
export async function fromBar(tabId: number | undefined, action: RecAction) {
  const state = await getRecState();
  if (!state || tabId === undefined || state.tabId !== tabId) throw new Error('Not the recorded tab.');
  return controlRecording(action);
}

/** Draw on the bar (Pro): only in the tab being recorded, while it records. */
export async function drawFromBar(tabId: number | undefined) {
  const state = await getRecState();
  if (!state || tabId === undefined || state.tabId !== tabId || state.host === 'window') throw new Error('Not the recorded tab.');
  if (state.phase !== 'recording' && state.phase !== 'paused') return false;
  const on = await toggleDraw(tabId);
  void toBar(tabId, { type: 'draw', on });
  return on;
}

/** Keyboard shortcut: start on the current tab, or stop the running recording. */
export async function toggleRecording(tabId: number | undefined) {
  if (await getRecState()) return controlRecording('stop');
  if (!tabId) return;
  return startRecording(tabId);
}
