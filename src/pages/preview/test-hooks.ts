import { exportImages, exportPdf, planSplits, renderCopy, type ExportFormat, type SplitPlan } from '../../lib/export/exporter';
import { TileSource } from '../../lib/image/render';
import { loadSettings, sanitizeSettings, type Settings } from '../../lib/settings';
import { getBlob, getCapture, updateCapture } from '../../lib/storage/db';
import { toMarkdown, toPlainText } from '../../lib/text/words';
import { exportWords } from '../../annotate/apply';
import { findSensitive } from '../../annotate/detect';
import type { EditDoc } from '../../annotate/model';

/** E2E-only hooks (compiled out of production builds). */
async function b64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function ctx(id: string, patch: Partial<Settings> = {}) {
  const rec = await getCapture(id);
  if (!rec) throw new Error('missing capture');
  const settings = sanitizeSettings({ ...(await loadSettings()), ...patch });
  return { rec, settings, tiles: new TileSource(rec) };
}

/** What tests read: the planner itself holds an entry for every row. */
const planOnly = ({ pages, ...plan }: SplitPlan) => ({ ...plan, capacity: pages?.capacity, cutsThrough: pages ? plan.cuts.filter((y) => pages.cutsThrough(y)) : undefined });

export const previewTestHooks = {
  getRecord: (id: string) => getCapture(id),
  /** Same as dragging split lines in the preview. */
  setSplits: (id: string, cuts: number[] | null) => updateCapture(id, (r) => void (r.splits = cuts)),
  async waitFor(id: string, ocr = false, timeoutMs = 120000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const r = await getCapture(id);
      if (r && r.status === 'ready' && (!ocr || ['done', 'skipped', 'error'].includes(r.ocr.status))) return r;
      if (Date.now() > end) throw new Error(`timeout waiting for ${id}: ${r?.status} / ${r?.ocr.status}`);
      await new Promise((res) => setTimeout(res, 200));
    }
  },
  /** Same as placing PDF page breaks by hand. */
  setPdfBreaks: (id: string, rows: number[] | null) => updateCapture(id, (r) => void (r.pdfBreaks = rows?.map((y) => ({ y, own: true })) ?? null)),
  async plan(id: string, patch: Partial<Settings>, format: ExportFormat) {
    const { rec, settings, tiles } = await ctx(id, patch);
    try {
      return planOnly(await planSplits(rec, tiles, settings, format));
    } finally {
      tiles.close();
    }
  },
  async exportImages(id: string, patch: Partial<Settings> = {}, format: 'png' | 'jpeg' | 'webp' = 'png') {
    const { rec, settings, tiles } = await ctx(id, patch);
    try {
      const plan = await planSplits(rec, tiles, settings, format);
      const files = await exportImages(rec, tiles, settings, plan, format);
      return { plan: planOnly(plan), files: await Promise.all(files.map(async (f) => ({ name: f.name, data: await b64(f.blob) }))) };
    } finally {
      tiles.close();
    }
  },
  async exportPdf(id: string, patch: Partial<Settings> = {}) {
    const { rec, settings, tiles } = await ctx(id, patch);
    try {
      const plan = await planSplits(rec, tiles, settings, 'pdf');
      const f = await exportPdf(rec, tiles, settings, plan);
      return { plan: planOnly(plan), name: f.name, data: await b64(f.blob) };
    } finally {
      tiles.close();
    }
  },
  /** The picture "Copy image" puts on the clipboard. */
  async copyImage(id: string, patch: Partial<Settings> = {}) {
    const { rec, settings, tiles } = await ctx(id, patch);
    try {
      const { canvas, scale } = await renderCopy(rec, tiles, settings);
      return { width: canvas.width, height: canvas.height, scale };
    } finally {
      tiles.close();
    }
  },
  /** Everything stored for a capture, as hashes: changes if anything about it does. */
  async fingerprint(id: string) {
    const rec = (await getCapture(id))!;
    const hash = async (d: BufferSource) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const out = [await hash(new TextEncoder().encode(JSON.stringify(rec)))];
    for (const key of [...rec.tiles.map((x) => x.key), rec.thumbKey!]) out.push(await hash(await (await getBlob(key))!.arrayBuffer()));
    return out;
  },
  async blob(key: string) {
    const b = await getBlob(key);
    return b ? b64(b) : null;
  },
  async text(id: string) {
    const rec = await getCapture(id);
    const words = exportWords(rec!);
    return { plain: toPlainText(words), md: toMarkdown(words, rec!.title) };
  },
  setEdits: (id: string, edits: EditDoc | undefined) => updateCapture(id, (r) => void (r.edits = edits)),
  async findSensitive(id: string) {
    const rec = await getCapture(id);
    return findSensitive(rec!.words);
  },
};
