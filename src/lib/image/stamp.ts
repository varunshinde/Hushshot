import { isolate } from '../../i18n/format';
import { langInfo } from '../../i18n/langs';
import { getLang } from '../../i18n/t';
import type { Settings } from '../settings';

/**
 * The page's address and the capture date in a strip above or below an image.
 * It is drawn only into the copy being downloaded or copied. The saved capture
 * is never changed, so its words, crop, annotations and page breaks stay where
 * they are.
 */

/** Sizes in CSS px; multiplied by the capture's scale. */
const FONT = 12;
const LINE = 18;
const PAD_X = 12;
const PAD_Y = 6;
/** Longest address shown, in lines. */
const MAX_LINES = 4;
/** The tallest strip possible: a full address, the date on its own line, and the padding. */
export const MAX_STRIP = (MAX_LINES + 1) * LINE + 2 * PAD_Y;

export interface StampRow {
  left: string;
  right?: string;
}

/** The address and note on one line when they fit, otherwise the address wrapped and the note below it. */
export function stampRows(url: string, note: string, width: number, gap: number, measure: (s: string) => number): StampRow[] {
  if (!url) return note ? [{ left: note }] : [];
  if (measure(url) + (note ? gap + measure(note) : 0) <= width) return [{ left: url, ...(note && { right: note }) }];
  const rows: StampRow[] = [];
  let rest = url;
  while (rest && rows.length < MAX_LINES) {
    const last = rows.length === MAX_LINES - 1;
    if (measure(rest) <= width) {
      rows.push({ left: rest });
      break;
    }
    // The longest start of what's left that fits; always at least one character, so this ends.
    let lo = 1;
    let hi = Math.min(rest.length, 4000);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (measure(rest.slice(0, mid) + (last ? '…' : '')) <= width) lo = mid;
      else hi = mid - 1;
    }
    rows.push({ left: rest.slice(0, lo) + (last ? '…' : '') });
    rest = rest.slice(lo);
  }
  if (note) rows.push({ left: note });
  return rows;
}

/** The capture date as chosen in Settings; '' when it's turned off. */
export function stampDate(time: number, kind: Settings['stampDate'], locale = `${getLang()}-u-nu-latn`): string {
  const d = new Date(time);
  if (kind === 'none') return '';
  if (kind === 'iso') return d.toISOString().replace(/\.\d+Z$/, 'Z');
  const s = kind === 'date' ? d.toLocaleDateString(locale, { dateStyle: 'medium' }) : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  // An Arabic date keeps its own reading order next to the address and part number.
  return langInfo(getLang()).dir === 'rtl' ? isolate(s) : s;
}

export interface Strip {
  rows: StampRow[];
  height: number;
  scale: number;
}

const font = (scale: number) => `${FONT * scale}px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;

/** What the strip for an image `width` px wide holds, and its height. */
export function layoutStrip(url: string, note: string, width: number, scale: number): Strip {
  const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
  ctx.font = font(scale);
  const rows = stampRows(url, note, Math.max(1, width - 2 * PAD_X * scale), 2 * PAD_X * scale, (s) => ctx.measureText(s).width);
  return { rows, height: rows.length ? Math.ceil((rows.length * LINE + 2 * PAD_Y) * scale) : 0, scale };
}

/** `image` with the strip above or below it, as a new picture. The image's own pixels are copied as they are. */
export function addStrip(image: OffscreenCanvas, strip: Strip, where: 'top' | 'bottom'): OffscreenCanvas {
  const { rows, height, scale } = strip;
  if (!height) return image;
  const out = new OffscreenCanvas(image.width, image.height + height);
  const ctx = out.getContext('2d', { alpha: false, colorSpace: 'srgb', willReadFrequently: true })!;
  const top = where === 'top' ? 0 : image.height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, top, out.width, height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, where === 'top' ? height : 0);
  // A thin line between the strip and the page, so it doesn't look like part of it.
  const line = Math.max(1, Math.round(scale));
  ctx.fillStyle = '#d1d5db';
  ctx.fillRect(0, where === 'top' ? height - line : top, out.width, line);
  ctx.fillStyle = '#374151';
  ctx.font = font(scale);
  ctx.textBaseline = 'middle';
  // Addresses read left to right in every language.
  ctx.direction = 'ltr';
  rows.forEach((r, i) => {
    const y = top + (PAD_Y + (i + 0.5) * LINE) * scale;
    ctx.textAlign = 'left';
    ctx.fillText(r.left, PAD_X * scale, y);
    if (!r.right) return;
    ctx.textAlign = 'right';
    ctx.fillText(r.right, out.width - PAD_X * scale, y);
  });
  return out;
}
