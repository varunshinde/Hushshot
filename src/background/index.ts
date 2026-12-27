import { isTrustedSender, type BackgroundRequest, type ContentRequest, type Reply } from '../lib/messages';
import { loadSettings, saveSettings } from '../lib/settings';
import { getCapture, putBlob } from '../lib/storage/db';
import type { CaptureMode } from '../lib/types';
import { autoSave } from './auto-save';
import { cancelActive, cleanUp, runCapture, type CaptureOutcome, type CaptureRequest } from './capture';
import { printTabToPdf } from './engines/cdp';
import { ensureOffscreen, ocrInOffscreen } from './offscreen';
import { controlRecording, drawFromBar, fromBar, getRecState, onEnded, onTabUpdated, onTick, onRecorderClosed, recoverInterrupted, startRecording, startScreenRecording, toggleRecording, windowFailed, windowReady, windowStarting } from './record';
import { listRecordings } from '../record/store';
import { tc } from '../i18n/core';
import { initCoreI18n } from '../i18n/core';

const COMMANDS: Record<string, CaptureMode> = {
  'capture-visible': 'visible',
  'capture-full': 'full',
  'capture-region': 'region',
  'capture-element': 'element',
};

/** Shortcut-triggered captures have no popup to show errors in, so open the preview page with the message. */
async function reportOutcome(outcome: CaptureOutcome) {
  if (outcome.ok || outcome.cancelled) return;
  const url = chrome.runtime.getURL(`/preview.html?error=${encodeURIComponent(outcome.code)}&message=${encodeURIComponent(outcome.error)}`);
  await chrome.tabs.create({ url });
}

/** Popup captures run detached: the popup only waits for the background to accept the request, then closes. */
function startPopupCapture(req: CaptureRequest) {
  runCapture(req)
    .then(reportOutcome)
    .catch((e) => reportOutcome({ ok: false, error: String((e as Error)?.message ?? e), code: 'error' }));
}

async function printPdf(id: string): Promise<string> {
  const rec = await getCapture(id);
  if (!rec?.sourceTabId) throw new Error('Capture not found.');
  if (!(await chrome.permissions.contains({ permissions: ['debugger'] }))) {
    throw new Error('Print-style PDF needs Sharp mode, which Chrome has turned off for this extension. Reinstall it to restore Sharp mode.');
  }
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(rec.sourceTabId);
  } catch {
    throw new Error(tc('bg.vectorTabClosed'));
  }
  if (tab.url !== rec.url) throw new Error(tc('bg.vectorTabMoved'));
  const bytes = await printTabToPdf(tab.id!);
  if (!(await getCapture(id))) throw new Error('Capture not found.'); // deleted meanwhile
  const key = `${id}/vector.pdf`;
  await putBlob(key, new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  return key;
}

async function handle(msg: BackgroundRequest | ContentRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'capture': {
      // Reply at once so the popup can close; errors are shown in a new tab like shortcut captures.
      startPopupCapture({ mode: msg.mode, tabId: msg.tabId, pickContainer: msg.pickContainer });
      return { accepted: true };
    }
    case 'cancel':
      return cancelActive();
    case 'content-cancel':
      return cancelActive(sender.tab?.id);
    case 'print-pdf':
      return printPdf(msg.id);
    case 'ocr':
      return ocrInOffscreen(msg.id);
    case 'auto-save':
      return autoSave(msg);
    case 'clean-up':
      return cleanUp();
    case 'rec-start':
      return startRecording(msg.tabId, { test: msg.test });
    case 'rec-control':
      return controlRecording(msg.action);
    case 'rec-state': {
      const recovered = await recoverInterrupted();
      return { state: await getRecState(), recovered };
    }
    case 'rec-start-screen':
      return startScreenRecording();
    case 'rec-window-starting':
      return windowStarting(msg.id, sender);
    case 'rec-window-ready':
      return windowReady(msg.id, msg.countdown);
    case 'rec-window-failed':
      return windowFailed(msg.id);
    case 'content-rec':
      return fromBar(sender.tab?.id, msg.action);
    case 'content-draw':
      return drawFromBar(sender.tab?.id);
    case 'rec-tick':
      return onTick(msg.id, msg.elapsedMs, msg.paused);
    case 'rec-ended':
      return onEnded(msg.id, msg.reason, msg.saved, msg.error);
    default:
      throw new Error('Unknown request');
  }
}

/** Toolbar icon: the popup menu, or (one-click mode) a full-page capture with no popup. */
async function applyToolbarClick() {
  const s = await loadSettings();
  await chrome.action.setPopup({ popup: s.toolbarClick === 'capture' ? '' : 'popup.html' });
}

export function main() {
  void initCoreI18n();
  void applyToolbarClick();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) void applyToolbarClick();
  });
  // Only fires when there's no popup, i.e. in one-click mode.
  chrome.action.onClicked.addListener((tab) => startPopupCapture({ mode: 'full', tabId: tab.id }));

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (command === 'record-tab') {
      await toggleRecording(tab?.id).catch((e) => reportOutcome({ ok: false, error: String((e as Error)?.message ?? e), code: 'error' }));
      return;
    }
    const mode = COMMANDS[command];
    if (!mode) return;
    const outcome = await runCapture({ mode, tabId: tab?.id });
    await reportOutcome(outcome);
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.target !== 'background') return false;
    if (!isTrustedSender(sender, msg)) {
      sendResponse({ ok: false, error: 'Untrusted sender' } satisfies Reply);
      return false;
    }
    handle(msg, sender).then(
      (value) => sendResponse({ ok: true, value } satisfies Reply),
      (e) => sendResponse({ ok: false, error: String((e as Error)?.message ?? e) } satisfies Reply),
    );
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => void onRecorderClosed(tabId));
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status === 'complete') void onTabUpdated(tabId);
  });

  // A recording cut off by a crash or a closed browser keeps what was saved.
  void recoverInterrupted().catch(() => {});
  // Files left by a capture that was cut off belong to nothing: delete them.
  void cleanUp().catch(() => {});

  // Never open a welcome page or anything else on install.
  chrome.runtime.onInstalled.addListener(() => {});

  if (import.meta.env.MODE === 'e2e') {
    // Test-only hooks (absent from production builds): Playwright drives captures through these.
    Object.assign(globalThis, {
      __lcTest: {
        capture: (req: CaptureRequest) => runCapture({ openPreview: false, ...req }),
        cancel: () => cancelActive(),
        loadSettings,
        saveSettings,
        ensureOffscreen,
        cleanUp,
        printPdf,
        recStart: (tabId: number) => startRecording(tabId, { test: true }),
        recStartTab: (tabId: number) => startRecording(tabId),
        recStartScreen: startScreenRecording,
        recControl: (action: 'pause' | 'resume' | 'stop' | 'discard') => controlRecording(action, false),
        recState: getRecState,
        recRecover: recoverInterrupted,
        recList: () => listRecordings(20),
      },
    });
  }
}
