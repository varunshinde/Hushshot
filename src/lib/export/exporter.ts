import { docOf, exportWords, renderEdited } from '../../annotate/apply';
import { bounds, expand } from '../../annotate/model';
import { composes, renderComposed } from '../../edition';
import { mapRow, pageUnits, PagePlanner, withoutMarks } from '../image/pages';
import { edgeColour, readPixels, restack, rowEnergyFrom, scanRows, type TileSource } from '../image/render';
import { computeSplits, segmentsFromCuts, type Segment } from '../image/split';
import { fitLayout, pageForSegment, type FitLayout, type PdfImage, type PdfPageInput } from '../pdf/build';
import type { Settings } from '../settings';
import { lineIntervals, wordsForArea } from '../text/words';
import type { CaptureRecord, Interval, PageBreak, Rect } from '../types';
import { buildFilename } from './filename';
import { runExportJob } from './worker-client';

export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'pdf';

export interface SplitPlan {
  area: Rect;
  cuts: number[];
  segments: Segment[];
  /** PDF only: the planner that chose the breaks. */
  pages?: PagePlanner;
}

export function exportArea(rec: CaptureRecord): Rect {
  return rec.crop ?? { x: 0, y: 0, width: rec.width, height: rec.height };
}

/** Forbidden intervals relative to the export area: DOM layout data plus OCR text lines. */
export function localForbidden(rec: CaptureRecord, area: Rect): Interval[] {
  const ocr = lineIntervals(rec.words.filter((w) => w.source === 'ocr'));
  return [...rec.forbidden, ...ocr]
    .map(([a, b]) => [a - area.y, b - area.y] as Interval)
    .filter(([a, b]) => b > 0 && a < area.height);
}

/** One page layout for the whole PDF, so every page has the same size, orientation and scale. */
export function pdfLayout(rec: CaptureRecord, s: Settings): FitLayout {
  const area = exportArea(rec);
  return fitLayout(area.width, area.height, pdfLayoutOptions(rec, s));
}

export function pdfLayoutOptions(rec: CaptureRecord, s: Settings) {
  return { paper: s.pdfPageSize, margins: s.pdfMargins, orientation: s.pdfOrientation, dpi: rec.dpi, footer: s.pdfStamp };
}

/** Footer text for "page address and date" PDFs. */
export function pdfFooter(rec: CaptureRecord, page: number, pages: number) {
  const when = new Date(rec.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return { left: rec.url, right: `Captured ${when} \u00b7 Page ${page} of ${pages}` };
}

/** Canvas limits for one page or part: rows, and pixels in all. */
const MAX_ROWS = 16000;
const MAX_PIXELS = 240e6;

/** Chooses the PDF's page breaks; the result page also uses it while the user drags one. */
async function pagePlanner(rec: CaptureRecord, tiles: TileSource, s: Settings, area: Rect): Promise<PagePlanner> {
  const rowsMax = Math.min(MAX_ROWS, Math.floor(MAX_PIXELS / area.width));
  const free = s.pdfPageSize === 'fit' || s.pdfPageSize === 'continuous';
  let capacity = s.pdfPageSize === 'continuous' ? Math.floor(s.maxSegmentHeight * 1.15) : pdfLayout(rec, s).rowsPerPage;
  if (free) capacity = Math.min(capacity, rowsMax);
  const scan = await scanRows(tiles, rec.placements, area);
  const marks = (docOf(rec)?.items ?? []).map((a) => expand(bounds(a), a.width));
  const units = pageUnits({ words: rec.words, units: rec.units, forbidden: rec.forbidden, marks }, area, rec.scale);
  const rows = { ...scan, blank: withoutMarks(scan.blank, marks.map((m) => [m.y - area.y, m.y + m.height - area.y])) };
  return new PagePlanner(Math.round(area.height), units, rows, {
    capacity: Math.max(50, capacity - s.segmentOverlap),
    mode: free ? 'fit' : 'even',
    scale: rec.scale,
    overlap: s.segmentOverlap,
    maxPage: Math.min(rowsMax, 2 * capacity) - s.segmentOverlap,
  });
}

/** Breaks the PDF keeps. Captures made before 0.9.0 had one list for images and PDFs. */
export const pdfBreaks = (rec: CaptureRecord): PageBreak[] | null =>
  rec.pdfBreaks !== undefined ? rec.pdfBreaks : (rec.splits?.map((y) => ({ y, own: true })) ?? null);

export async function planSplits(rec: CaptureRecord, tiles: TileSource, s: Settings, format: ExportFormat): Promise<SplitPlan> {
  const area = exportArea(rec);
  const H = Math.round(area.height);
  if (format === 'pdf') {
    const pages = await pagePlanner(rec, tiles, s, area);
    const cuts = pages.plan(pdfBreaks(rec)?.map((b) => b.y));
    return { area, cuts, segments: segmentsFromCuts(H, cuts, s.segmentOverlap), pages };
  }
  let cuts: number[];
  if (rec.splits) {
    cuts = rec.splits.filter((c) => c > 0 && c < H);
  } else {
    const energy = rowEnergyFrom(tiles, rec.placements, area);
    cuts = (await computeSplits(H, localForbidden(rec, area), { target: s.maxSegmentHeight, maxFrac: 1.15, hardMax: MAX_ROWS }, energy)).cuts;
  }
  return { area, cuts, segments: segmentsFromCuts(H, cuts, s.segmentOverlap) };
}

export function segmentRect(area: Rect, seg: Segment): Rect {
  return { x: area.x, y: area.y + seg.y0, width: area.width, height: seg.y1 - seg.y0 };
}

export interface ExportedFile {
  name: string;
  blob: Blob;
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;

export async function exportImages(
  rec: CaptureRecord,
  tiles: TileSource,
  s: Settings,
  plan: SplitPlan,
  format: 'png' | 'jpeg' | 'webp',
  onProgress?: (p: number) => void,
): Promise<ExportedFile[]> {
  const out: ExportedFile[] = [];
  // Background, rotation or resize make one composed picture instead of parts.
  const one = composes(rec);
  const total = one ? 1 : plan.segments.length;
  const date = new Date(rec.createdAt);
  for (let i = 0; i < total; i++) {
    const canvas = one ? await renderComposed(tiles, rec, plan.area) : await renderEdited(tiles, rec, segmentRect(plan.area, plan.segments[i]));
    let blob: Blob;
    if (format === 'png') {
      const px = readPixels(canvas);
      const bytes = await runExportJob({ op: 'png', rgba: px.data.buffer as ArrayBuffer, width: px.width, height: px.height, dpi: rec.dpi }, [px.data.buffer]);
      blob = new Blob([bytes as BlobPart], { type: 'image/png' });
    } else {
      blob = await canvas.convertToBlob({ type: MIME[format], quality: s.lossyQuality });
    }
    const ext = format === 'jpeg' ? 'jpg' : format;
    out.push({ name: buildFilename(s.filenameTemplate, { title: rec.title, date, part: i + 1, total, ext }), blob });
    onProgress?.((i + 1) / total);
  }
  return out;
}

export async function exportZip(rec: CaptureRecord, s: Settings, files: ExportedFile[]): Promise<ExportedFile> {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = new Uint8Array(await f.blob.arrayBuffer());
  const bytes = await runExportJob({ op: 'zip', files: entries }, Object.values(entries).map((b) => b.buffer));
  return { name: buildFilename(s.filenameTemplate, { title: rec.title, date: new Date(rec.createdAt), ext: 'zip' }), blob: new Blob([bytes as BlobPart], { type: 'application/zip' }) };
}

export async function exportPdf(
  rec: CaptureRecord,
  tiles: TileSource,
  s: Settings,
  plan: SplitPlan,
  onProgress?: (p: number) => void,
): Promise<ExportedFile> {
  const pages: PdfPageInput[] = [];
  const layout = pdfLayoutOptions(rec, s);
  const doc = pdfLayout(rec, s);
  const n = plan.segments.length;
  const pageColour = (await scanRows(tiles, rec.placements, plan.area)).background;
  for (let i = 0; i < n; i++) {
    const seg = plan.segments[i];
    const rect = segmentRect(plan.area, seg);
    let canvas = await renderEdited(tiles, rec, rect);
    // Words under a redaction never reach the PDF's text layer.
    let words = wordsForArea(exportWords(rec), rect);
    // Paper pages: blank areas take up or give back a little room, so the page is filled.
    const strips = plan.pages?.strips(seg.y0, seg.y1);
    if (strips) {
      canvas = restack(canvas, strips, seg.y0);
      words = words.map((w) => ({ ...w, y: mapRow(strips, seg.y0 + w.y + w.h / 2) - w.h / 2 }));
    }
    // The last page of a paper PDF ends with the page's own colour, not a long stretch of its footer's.
    const paper = s.pdfPageSize !== 'fit' && s.pdfPageSize !== 'continuous';
    const background = (paper && i === n - 1 ? null : edgeColour(canvas)) ?? pageColour;
    let image: PdfImage;
    if (s.pdfSmaller) {
      const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: s.lossyQuality });
      image = { kind: 'jpeg', width: canvas.width, height: canvas.height, data: new Uint8Array(await jpg.arrayBuffer()) };
    } else {
      const px = readPixels(canvas);
      const data = await runExportJob({ op: 'flate', rgba: px.data.buffer as ArrayBuffer, width: px.width, height: px.height }, [px.data.buffer]);
      image = { kind: 'flate-rgb', width: canvas.width, height: canvas.height, data };
    }
    pages.push({
      image,
      words,
      background,
      ...pageForSegment(canvas.width, canvas.height, layout, doc),
      ...(s.pdfStamp ? { footer: pdfFooter(rec, i + 1, n) } : {}),
    });
    onProgress?.(((i + 1) / n) * 0.9);
  }
  const bytes = await runExportJob(
    { op: 'pdf', pages, meta: { title: rec.title, subject: rec.url, created: new Date(rec.createdAt) } },
    pages.map((p) => p.image.data.buffer),
  );
  onProgress?.(1);
  return {
    name: buildFilename(s.filenameTemplate, { title: rec.title, date: new Date(rec.createdAt), ext: 'pdf' }),
    blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }),
  };
}

/** Rough output sizes for the preview header. */
export function estimateSizes(rec: CaptureRecord, s: Settings) {
  const area = exportArea(rec);
  const tilePx = rec.tiles.reduce((n, t) => n + t.width * t.height, 0) || 1;
  const png = (rec.tileBytes * (area.width * area.height)) / tilePx;
  return { png, pdf: s.pdfSmaller ? area.width * area.height * 0.18 : png * 1.04 };
}
