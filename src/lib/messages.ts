import type { ReadyFile } from '../offscreen/auto-save';
import type { RecordCaps } from '../record/caps';
import type { Settings } from './settings';
import type { CaptureMode } from './types';

/** Messages handled by the service worker. */
export type BackgroundRequest =
  /** Replies as soon as the capture is accepted; the capture then runs on its own. */
  | { target: 'background'; type: 'capture'; mode: CaptureMode; tabId?: number; pickContainer?: boolean }
  | { target: 'background'; type: 'cancel' }
  | { target: 'background'; type: 'print-pdf'; id: string }
  | { target: 'background'; type: 'ocr'; id: string }
  /** Delete stored files that belong to no capture or recording. */
  | { target: 'background'; type: 'clean-up' }
  | { target: 'background'; type: 'measure'; tabId: number }
  /** From the offscreen document: an automatic download is ready to save, or couldn't be made. */
  | { target: 'background'; type: 'auto-save'; id: string; folder: string; files?: ReadyFile[]; error?: string }
  /** Screen recording (popup, shortcut). */
  | { target: 'background'; type: 'rec-start'; tabId: number; test?: boolean }
  | { target: 'background'; type: 'rec-start-screen' }
  /** From the recorder window (window or screen recording). */
  | { target: 'background'; type: 'rec-window-starting'; id: string }
  | { target: 'background'; type: 'rec-window-ready'; id: string; countdown: boolean }
  | { target: 'background'; type: 'rec-window-failed'; id: string }
  | { target: 'background'; type: 'rec-control'; action: RecAction }
  | { target: 'background'; type: 'rec-state' }
  /** From the offscreen recorder. */
  | { target: 'background'; type: 'rec-tick'; id: string; elapsedMs: number; paused: boolean }
  | { target: 'background'; type: 'rec-ended'; id: string; reason: string; saved: boolean; error?: string };

export type RecAction = 'pause' | 'resume' | 'stop' | 'discard';

/** Messages handled by the offscreen document. */
/** Offscreen documents only get chrome.runtime, so the service worker passes settings along. */
export type OffscreenRequest =
  | { target: 'offscreen'; type: 'finalize'; id: string; settings: Settings }
  | { target: 'offscreen'; type: 'ocr'; id: string; settings: Settings }
  /** Make the capture's download files. Replies at once; 'auto-save' follows. */
  | { target: 'offscreen'; type: 'auto-save'; id: string; settings: Settings }
  | { target: 'offscreen'; type: 'rec-prepare'; id: string; streamId: string; title: string; url: string; settings: Settings; test?: boolean; viewport?: { w: number; h: number; dpr: number }; caps?: RecordCaps }
  | { target: 'offscreen'; type: 'rec-go' }
  | { target: 'offscreen'; type: 'rec-control'; action: RecAction };

/** Omit that keeps a union's members apart. */
export type UnionOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Messages a content script may send. Nothing else is accepted from a tab. */
export type ContentRequest =
  | { target: 'background'; type: 'content-cancel' }
  | { target: 'background'; type: 'content-rec'; action: RecAction }
  | { target: 'background'; type: 'content-draw' };

export type Reply<T = unknown> = { ok: true; value: T } | { ok: false; error: string; code?: string };

/** Broadcast on BroadcastChannel(EVENTS_CHANNEL) between extension contexts. */
export type ExtensionEvent =
  | { type: 'capture-updated'; id: string }
  | { type: 'ocr-progress'; id: string; progress: number; status: string }
  | { type: 'capture-progress'; tabId: number; stage: string; progress: number };

export const EVENTS_CHANNEL = 'localcapture-events';

const CONTENT_ALLOWED = new Set(['content-cancel', 'content-rec', 'content-draw']);

/**
 * Accept a runtime message only if it comes from this extension: one of its
 * own pages (popup, preview, options, offscreen), or — for the narrow set of
 * content-script messages — a script this extension injected.
 */
export function isTrustedSender(
  sender: chrome.runtime.MessageSender,
  message: unknown,
  extensionId: string = chrome.runtime.id,
): boolean {
  if (!sender || sender.id !== extensionId) return false;
  const origin = `chrome-extension://${extensionId}/`;
  const fromExtensionPage = typeof sender.url === 'string' && sender.url.startsWith(origin);
  if (fromExtensionPage) return true;
  const type = (message as { type?: unknown } | null)?.type;
  return sender.tab !== undefined && typeof type === 'string' && CONTENT_ALLOWED.has(type);
}

export function broadcast(event: ExtensionEvent): void {
  const ch = new BroadcastChannel(EVENTS_CHANNEL);
  ch.postMessage(event);
  ch.close();
}

export function onEvent(handler: (e: ExtensionEvent) => void): () => void {
  const ch = new BroadcastChannel(EVENTS_CHANNEL);
  ch.onmessage = (ev) => handler(ev.data as ExtensionEvent);
  return () => ch.close();
}

export async function sendToBackground<T>(msg: BackgroundRequest): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(msg)) as Reply<T> | undefined;
  if (!reply) throw new Error('No reply from background');
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code });
  return reply.value;
}
