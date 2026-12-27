import { exportFiles } from '../lib/export/exporter';
import { TileSource } from '../lib/image/render';
import type { Settings } from '../lib/settings';
import { getCapture } from '../lib/storage/db';

/** A file made here, waiting for the service worker to download it (only it can). */
export interface ReadyFile {
  name: string;
  url: string;
}

/** The files the result page's Download button would make, with the capture left as it is. */
export async function makeFiles(id: string, settings: Settings): Promise<ReadyFile[]> {
  const rec = await getCapture(id);
  if (!rec) throw new Error(`Capture ${id} not found`);
  const tiles = new TileSource(rec);
  try {
    const files = await exportFiles(rec, tiles, settings, settings.downloadFormat);
    return files.map((f) => ({ name: f.name, url: URL.createObjectURL(f.blob) }));
  } finally {
    tiles.close();
  }
}
