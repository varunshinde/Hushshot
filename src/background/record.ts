import { restrictionReason } from '../lib/capture/restricted';
import type { RecAction } from '../lib/messages';
import { loadSettings } from '../lib/settings';
import { newId } from '../lib/storage/db';
import { deleteRecording, listRecordings, updateRecording } from '../record/store';
import { sendToOffscreen } from './offscreen';

/**
 * Screen recording controller. The recorder itself runs in the offscreen
 * document; this keeps the state (in session storage, so it survives the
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

/**
 * Recordings left in "recording" state with no recorder running were cut off
 * (crash, browser closed). Their saved chunks are kept and marked recovered.
 */
export async function recoverInterrupted(): Promise<string[]> {
  const state = await getRecState();
  // A recording that is starting has no recorder page yet; give it time before calling it lost.
  const starting = state && (state.phase === 'starting' || state.phase === 'countdown') && Date.now() - (state.since ?? 0) < 30_000;
  if (state && (starting || (await offscreenAlive()))) return [];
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

export async function startRecording(tabId: number, opts: { test?: boolean } = {}): Promise<{ id: string }> {
  if (await getRecState()) {
    if (await offscreenAlive()) throw new Error('A recording is already running. Stop it first.');
    await recoverInterrupted();
  }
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
    await sendToOffscreen({ type: 'rec-prepare', id, streamId, title: tab.title ?? '', url: tab.url ?? '', settings, test, viewport });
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
  await sendToOffscreen({ type: 'rec-go' });
  await setRecState({ ...state, phase: 'recording', elapsedMs: 0 });
  badge('0:00');
  await showBar(state.tabId);
}

/** The floating controls in the recorded tab. Fails quietly where the page can't be scripted. */
async function showBar(tabId: number) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['/recbar.js'] }).catch(() => {});
}
const toBar = (tabId: number, msg: Record<string, unknown>) => chrome.tabs.sendMessage(tabId, { target: 'recbar', ...msg }).catch(() => {});

/** The page in the recorded tab changed: bring the controls back (if Chrome still lets us). */
export async function onTabUpdated(tabId: number) {
  const state = await getRecState();
  if (state?.tabId === tabId && (state.phase === 'recording' || state.phase === 'paused')) {
    await showBar(tabId);
    void toBar(tabId, { type: 'tick', elapsedMs: state.elapsedMs, paused: state.phase === 'paused' });
  }
}

export async function onTick(id: string, elapsedMs: number, paused: boolean) {
  const state = await getRecState();
  if (!state || state.id !== id) return;
  await setRecState({ ...state, phase: paused ? 'paused' : 'recording', elapsedMs });
  badge(paused ? 'II' : fmtElapsed(elapsedMs), paused ? '#5f6368' : RED);
  void toBar(state.tabId, { type: 'tick', elapsedMs, paused });
}

async function finish(id: string, saved: boolean, openResult: boolean) {
  const state = await getRecState();
  if (state?.id === id) {
    void toBar(state.tabId, { type: 'end' });
    await setRecState(null);
  }
  badge('');
  if (saved && openResult) await chrome.tabs.create({ url: chrome.runtime.getURL(`/recording.html?id=${id}`) });
}

export async function controlRecording(action: RecAction, openResult = true): Promise<{ id?: string; saved?: boolean; elapsedMs?: number }> {
  const state = await getRecState();
  if (!state) throw new Error('Nothing is being recorded.');
  if (action === 'pause' || action === 'resume') {
    const elapsedMs = await sendToOffscreen<number>({ type: 'rec-control', action });
    await onTick(state.id, elapsedMs, action === 'pause');
    return { elapsedMs };
  }
  const r = await sendToOffscreen<{ id: string; saved: boolean }>({ type: 'rec-control', action });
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

/** Keyboard shortcut: start on the current tab, or stop the running recording. */
export async function toggleRecording(tabId: number | undefined) {
  if (await getRecState()) return controlRecording('stop');
  if (!tabId) return;
  return startRecording(tabId);
}
