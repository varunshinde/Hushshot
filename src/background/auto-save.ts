import { saveUrl } from '../lib/export/save';
import { getCapture } from '../lib/storage/db';
import type { ReadyFile } from '../offscreen/auto-save';
import { flashBadge, openUnsaved } from './capture';

/**
 * Last step of "Download every capture automatically". The capture itself is
 * already in the list by now, so whatever happens here nothing is lost: if a
 * file can't be saved, the result page opens instead.
 */
export async function autoSave(msg: { id: string; folder: string; files?: ReadyFile[]; error?: string }): Promise<void> {
  try {
    if (!msg.files) throw new Error(msg.error);
    for (const f of msg.files) {
      // The file is let go when this function ends, so wait for Chrome to be done with it.
      if (!(await saveUrl(f.url, f.name, { folder: msg.folder, patient: true }))) return;
    }
    flashBadge((await getCapture(msg.id))?.sourceTabId, '✓');
  } catch (e) {
    console.error('Automatic download failed', e);
    if (await getCapture(msg.id)) await openUnsaved(msg.id);
  }
}
