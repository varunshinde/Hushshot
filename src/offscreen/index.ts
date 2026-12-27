import { isTrustedSender, type OffscreenRequest, type Reply } from '../lib/messages';
import { go, pause, prepare, resume, stop } from '../record/recorder';
import { sanitizeSettings, type Settings } from '../lib/settings';
import { makeFiles } from './auto-save';
import { finalize } from './finalize';
import { runOcr } from './ocr';
import { initCoreI18n } from '../i18n/core';

/** One OCR run at a time; later requests queue behind it. */
let ocrQueue: Promise<unknown> = Promise.resolve();
const queueOcr = (id: string, settings: Settings) =>
  (ocrQueue = ocrQueue.then(() => runOcr(id, settings)).catch((e) => console.error('OCR failed', e)));

const toBackground = (msg: Record<string, unknown>) => chrome.runtime.sendMessage({ target: 'background', ...msg }).catch(() => {});

/** One automatic download at a time. */
let saveQueue: Promise<unknown> = Promise.resolve();
async function makeAndSave(id: string, settings: Settings) {
  // A PDF holds the words read from pictures, so let that finish first.
  if (settings.downloadFormat === 'pdf' && settings.ocrMode === 'auto') await ocrQueue;
  const folder = settings.downloadFolder;
  let urls: string[] = [];
  try {
    const files = await makeFiles(id, settings);
    urls = files.map((f) => f.url);
    // The reply comes once Chrome has saved them.
    await toBackground({ type: 'auto-save', id, folder, files });
  } catch (e) {
    await toBackground({ type: 'auto-save', id, folder, error: String((e as Error)?.message ?? e) });
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
  }
}

async function handle(msg: OffscreenRequest): Promise<unknown> {
  switch (msg.type) {
    case 'finalize': {
      const settings = sanitizeSettings(msg.settings);
      await finalize(msg.id);
      if (settings.ocrMode === 'auto') queueOcr(msg.id, settings);
      return undefined;
    }
    case 'ocr':
      queueOcr(msg.id, sanitizeSettings(msg.settings));
      return undefined;
    case 'auto-save': {
      const settings = sanitizeSettings(msg.settings);
      saveQueue = saveQueue.then(() => makeAndSave(msg.id, settings)).catch((e) => console.error('Automatic download failed', e));
      return undefined;
    }
    case 'rec-prepare':
      return prepare({ ...msg, settings: sanitizeSettings(msg.settings) }, (id, reason, saved, error) =>
        toBackground({ type: 'rec-ended', id, reason, saved, error }),
      );
    case 'rec-go':
      go((id, elapsedMs, paused) => toBackground({ type: 'rec-tick', id, elapsedMs, paused }));
      return undefined;
    case 'rec-control':
      if (msg.action === 'pause') return pause();
      if (msg.action === 'resume') return resume();
      return stop(msg.action === 'discard');
  }
}

export function main() {
  void initCoreI18n();
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.target !== 'offscreen') return false;
    if (!isTrustedSender(sender, msg)) {
      sendResponse({ ok: false, error: 'Untrusted sender' } satisfies Reply);
      return false;
    }
    handle(msg as OffscreenRequest).then(
      (value) => sendResponse({ ok: true, value } satisfies Reply),
      (e) => sendResponse({ ok: false, error: String((e as Error)?.message ?? e), code: (e as { code?: string })?.code } satisfies Reply),
    );
    return true;
  });
}
