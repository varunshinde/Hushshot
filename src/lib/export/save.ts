import { withFolder } from './filename';

/**
 * Saving files through Chrome's downloads. A file made in memory stays until
 * the download has really ended: with "Ask where to save each time" the user
 * may take minutes to choose a folder.
 */

type End = { state: 'complete' | 'interrupted'; error?: string };

/** Starts listening before the download does, so a very quick end isn't missed. */
function watchEnds() {
  const ended = new Map<number, End>();
  let wake = () => {};
  const onChanged = (d: chrome.downloads.DownloadDelta) => {
    const state = d.state?.current;
    if (state !== 'complete' && state !== 'interrupted') return;
    ended.set(d.id, { state, error: d.error?.current });
    wake();
  };
  chrome.downloads.onChanged.addListener(onChanged);
  return {
    stop: () => chrome.downloads.onChanged.removeListener(onChanged),
    async of(id: number): Promise<End> {
      const [item] = await chrome.downloads.search({ id });
      if (item && item.state !== 'in_progress') return { state: item.state as End['state'], error: item.error };
      while (!ended.has(id)) await new Promise<void>((r) => (wake = r));
      return ended.get(id)!;
    },
  };
}

const cancelled = (error?: string) => /cancel/i.test(error ?? '');

/** Without a question to answer, a file from memory is saved at once. Don't keep the page waiting longer than this. */
const PATIENCE_MS = 10_000;

/**
 * Saves what `url` points to. Resolves to false when the user cancelled.
 * `ask`: let the user choose the folder and name; otherwise it goes to `folder` in Downloads.
 * `patient`: always wait for the real end. Chrome can be set to ask about every download itself.
 * `release` runs once Chrome no longer needs `url`.
 */
export async function saveUrl(url: string, name: string, { folder, ask = false, patient = ask }: { folder: string; ask?: boolean; patient?: boolean }, release: () => void = () => {}): Promise<boolean> {
  const ends = watchEnds();
  const done = () => (ends.stop(), release());
  let id: number;
  try {
    id = await chrome.downloads.download({ url, filename: ask ? name : withFolder(folder, name), conflictAction: 'uniquify', saveAs: ask });
  } catch (e) {
    done();
    if (cancelled((e as Error)?.message)) return false;
    throw e;
  }
  const end = ends.of(id).finally(done);
  const result = patient ? await end : await Promise.race([end, new Promise<null>((r) => setTimeout(() => r(null), PATIENCE_MS))]);
  if (result?.state !== 'interrupted') return true;
  if (cancelled(result.error)) return false;
  throw new Error(result.error ?? 'Download failed');
}

export function saveFile(file: { name: string; blob: Blob }, o: { folder: string; ask?: boolean }): Promise<boolean> {
  const url = URL.createObjectURL(file.blob);
  return saveUrl(url, file.name, o, () => URL.revokeObjectURL(url));
}
