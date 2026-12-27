import type { OffscreenRequest, Reply, UnionOmit } from '../lib/messages';
import { loadSettings, type Settings } from '../lib/settings';

const OFFSCREEN_PATH = '/offscreen.html';
let creating: Promise<void> | null = null;

/** The offscreen document hosts canvas work and the OCR Web Worker, off the service worker. */
export async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.BLOBS, chrome.offscreen.Reason.USER_MEDIA],
      justification: 'Stitch captured tiles, run on-device OCR in a Web Worker, and record the tab the user chose.',
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

export async function sendToOffscreen<T>(msg: UnionOmit<OffscreenRequest, 'target'>): Promise<T> {
  await ensureOffscreen();
  const reply = (await chrome.runtime.sendMessage({ ...msg, target: 'offscreen' })) as Reply<T> | undefined;
  if (!reply) throw new Error('Offscreen document did not reply');
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code });
  return reply.value;
}

export const finalizeInOffscreen = async (id: string, settings?: Settings) =>
  sendToOffscreen<void>({ type: 'finalize', id, settings: settings ?? (await loadSettings()) });
export const autoSaveInOffscreen = (id: string, settings: Settings) => sendToOffscreen<void>({ type: 'auto-save', id, settings });
export const ocrInOffscreen = async (id: string) => sendToOffscreen<void>({ type: 'ocr', id, settings: await loadSettings() });
