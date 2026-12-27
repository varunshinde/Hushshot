import { docOf, exportWords, renderEdited } from '../../annotate/apply';
import { bounds, expand } from '../../annotate/model';
import { composes, renderComposed } from '../../edition';
import { mapRow, pageUnits, PagePlanner, withoutMarks } from '../image/pages';
import { edgeColour, readPixels, restack, rowEnergyFrom, scanRows, type TileSource } from '../image/render';
import { computeSplits, segmentsFromCuts, type Segment } from '../image/split';
import { addStrip, layoutStrip, MAX_STRIP, stampDate } from '../image/stamp';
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
export function pdfFooter(rec: CaptureRecord, page: number, pages: number, date: Settings['stampDate'] = 'datetime') {
  const day = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  const when =
    date === 'none' ? '' : date === 'iso' ? stampDate(rec.createdAt, 'iso') : new Date(rec.createdAt).toLocaleString('en-GB', date === 'date' ? day : { ...day, hour: '2-digit', minute: '2-digit' });
  return { left: rec.url, link: rec.url, right: `${when && `Captured ${when} \u00b7 `}Page ${page} of ${pages}` };
}

/** The strip with the page address and date for an image, or null when it's turned off. */
function stripFor(rec: CaptureRecord, s: Settings, width: number, scale: number, part = 1, total = 1) {
  if (s.imageStamp === 'none') return null;
  const note = [stampDate(rec.createdAt, s.stampDate), total > 1 ? `${part}/${total}` : ''].filter(Boolean).join(' \u00b7 ');
  return layoutStrip(rec.url, note, width, scale);
}

/** `canvas` with the page address and date, when that's turned on. */
function stamped(canvas: OffscreenCanvas, rec: CaptureRecord, s: Settings, scale: number, part = 1, total = 1): OffscreenCanvas {
  const strip = stripFor(rec, s, canvas.width, scale, part, total);
  return strip && s.imageStamp !== 'none' ? addStrip(canvas, strip, s.imageStamp) : canvas;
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
    // Leave room for the strip with the address, so the finished picture stays within the limit.
    const hardMax = MAX_ROWS - (s.imageStamp === 'none' ? 0 : Math.ceil(MAX_STRIP * rec.scale));
    cuts = (await computeSplits(H, localForbidden(rec, area), { target: Math.min(s.maxSegmentHeight, hardMax), maxFrac: 1.15, hardMax }, energy)).cuts;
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
    const image = one ? await renderComposed(tiles, rec, plan.area) : await renderEdited(tiles, rec, segmentRect(plan.area, plan.segments[i]));
    const canvas = stamped(image, rec, s, rec.scale, i + 1, total);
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
      ...(s.pdfStamp ? { footer: pdfFooter(rec, i + 1, n, s.stampDate) } : {}),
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

/** Everything one download makes, in the format asked for: one file, or the parts of a long image. */
export async function exportFiles(
  rec: CaptureRecord,
  tiles: TileSource,
  s: Settings,
  format: ExportFormat,
  plan?: SplitPlan | null,
  onProgress?: (p: number) => void,
): Promise<ExportedFile[]> {
  const p = plan ?? (await planSplits(rec, tiles, s, format));
  if (format === 'pdf') return [await exportPdf(rec, tiles, s, p, onProgress)];
  const files = await exportImages(rec, tiles, s, p, format, onProgress);
  return files.length > 1 && s.multiPart === 'zip' ? [await exportZip(rec, s, files)] : files;
}

/** Largest image put on the clipboard. */
const COPY_MAX_SIDE = 16384;
const COPY_MAX_PIXELS = 120e6;
/** The most Google Docs accepts when pasting. */
const DOCS_MAX_PIXELS = 25e6;

/** How much a w × h picture must shrink to be copied: 1 when it fits as it is. */
export function copyScale(w: number, h: number, forDocs: boolean): number {
  const k = Math.min(1, COPY_MAX_SIDE / w, COPY_MAX_SIDE / h, Math.sqrt((forDocs ? DOCS_MAX_PIXELS : COPY_MAX_PIXELS) / (w * h)));
  // A little under, because sides are rounded and the strip's text can wrap differently at another size.
  return k < 1 ? k * 0.985 : 1;
}

/** The picture for "Copy image", made smaller only when it wouldn't fit. */
export async function renderCopy(rec: CaptureRecord, tiles: TileSource, s: Settings): Promise<{ canvas: OffscreenCanvas; scale: number }> {
  const area = exportArea(rec);
  const one = composes(rec) ? await renderComposed(tiles, rec, area) : null;
  const W = one?.width ?? Math.round(area.width);
  const H = one?.height ?? Math.round(area.height);
  const scale = copyScale(W, H + (stripFor(rec, s, W, rec.scale)?.height ?? 0), s.copyFit);
  let canvas = one;
  if (one && scale < 1) {
    canvas = new OffscreenCanvas(Math.max(1, Math.round(W * scale)), Math.max(1, Math.round(H * scale)));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(one, 0, 0, canvas.width, canvas.height);
  }
  canvas ??= await renderEdited(tiles, rec, area, scale);
  return { canvas: stamped(canvas, rec, s, rec.scale * scale), scale };
}

/** Rough output sizes for the preview header. */
export function estimateSizes(rec: CaptureRecord, s: Settings) {
  const area = exportArea(rec);
  const tilePx = rec.tiles.reduce((n, t) => n + t.width * t.height, 0) || 1;
  const png = (rec.tileBytes * (area.width * area.height)) / tilePx;
  return { png, pdf: s.pdfSmaller ? area.width * area.height * 0.18 : png * 1.04 };
}
