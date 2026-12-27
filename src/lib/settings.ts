import { LANG_PREFS, type LangPref } from '../i18n/langs';

export type Quality = 1 | 2 | 3 | 4;
export type EngineSetting = 'auto' | 'cdp' | 'scroll';
export type StickyMode = 'once' | 'hide' | 'asis';
export type PaperSize = 'fit' | 'a4' | 'letter' | 'legal' | 'continuous';
export type ImageStamp = 'none' | 'top' | 'bottom';
export type StampDate = 'datetime' | 'date' | 'iso' | 'none';
export type DownloadFormat = 'png' | 'pdf' | 'jpeg' | 'webp';
export type RecordQuality = '720p' | '1080p' | '1440p' | '2160p';
export const RECORD_QUALITIES: RecordQuality[] = ['720p', '1080p', '1440p', '2160p'];

export interface Settings {
  /** Language of Hushshot's screens: Chrome's own (auto) or a chosen one. */
  language: LangPref;
  /** Toolbar icon: open the capture menu, or capture the full page straight away. */
  toolbarClick: 'menu' | 'capture';
  quality: Quality;
  engine: EngineSetting;
  /** CDP tiling: scroll the page per tile (faithful) or render beyond the viewport. */
  cdpStrategy: 'scroll' | 'beyond';
  maxTileHeight: number;
  stickyMode: StickyMode;
  hideCookieBanners: boolean;
  hideChatWidgets: boolean;
  cookieSelectors: string;
  chatSelectors: string;
  /** CDP only: emulate prefers-color-scheme. */
  colorScheme: 'asis' | 'light' | 'dark';
  lazyPrepass: boolean;
  maxWaitMs: number;
  maxHeightCss: number;
  fullWidth: boolean;
  maxSegmentHeight: number;
  segmentOverlap: 0 | 40 | 80;
  multiPart: 'separate' | 'zip';
  imageFormat: 'png' | 'jpeg' | 'webp';
  lossyQuality: number;
  /** PDF page size. 'fit' pages are as tall as their content. */
  pdfPageSize: PaperSize;
  pdfMargins: 'none' | 'small' | 'normal';
  pdfOrientation: 'auto' | 'portrait' | 'landscape';
  pdfSmaller: boolean;
  /** Print the page address and capture date in each PDF page's footer. */
  pdfStamp: boolean;
  /** Add a strip with the page address and capture date to downloaded and copied images. */
  imageStamp: ImageStamp;
  /** How the capture date is written next to the page address, on images and in PDFs. */
  stampDate: StampDate;
  /** Format of the result page's main Download button (the last one used). */
  downloadFormat: DownloadFormat;
  ocrMode: 'auto' | 'demand';
  ocrLanguages: string[];
  ocrThreshold: boolean;
  ocrWholeImage: 'auto' | 'always' | 'never';
  filenameTemplate: string;
  downloadFolder: string;
  /** Let the user choose the folder and name of each download. */
  saveAs: boolean;
  /** Download every capture as soon as it's taken, without opening the result page. */
  autoDownload: boolean;
  /** Make copied images small enough for Google Docs. */
  copyFit: boolean;
  openPreview: boolean;
  /** Screen recording: include the microphone (needs a one-time permission). */
  recordMic: boolean;
  /** Screen recording: include the tab's own sound. */
  recordTabAudio: boolean;
  /** Screen recording: count down 3-2-1 on the toolbar icon before starting. */
  recordCountdown: boolean;
  /** Screen recording: the largest size recorded; smaller tabs are recorded as they are. */
  recordQuality: RecordQuality;
  /** Screen recording: stop automatically after this many minutes. */
  recordMaxMinutes: number;
  /** Screen recording: frames per second (60 is Pro). */
  recordFps: 30 | 60;
  /** Screen recording: file format. MP4 plays everywhere (QuickTime, Windows, VLC, phones); WebM is Chrome's own. */
  recordFile: 'mp4' | 'webm';
  /** Screen recording: show the webcam in a bubble (Pro). */
  recordWebcam: boolean;
  /** Webcam bubble corner: bottom-right, bottom-left, top-right, top-left. */
  recordCamPos: 'br' | 'bl' | 'tr' | 'tl';
  /** Webcam bubble size. */
  recordCamSize: 's' | 'm' | 'l';
  /** Ask the camera to blur the background, where Chrome and the system support it. */
  recordCamBlur: boolean;
}

export const DEFAULT_COOKIE_SELECTORS = [
  '#onetrust-banner-sdk',
  '#onetrust-consent-sdk',
  '#CybotCookiebotDialog',
  '.cc-window',
  '.cookie-banner',
  '#cookie-banner',
  '[id*="cookie-consent" i]',
  '[class*="cookie-consent" i]',
  '[aria-label*="cookie" i][role="dialog"]',
  '.fc-consent-root',
  '#usercentrics-root',
].join('\n');

export const DEFAULT_CHAT_SELECTORS = [
  '#intercom-container',
  '.intercom-lightweight-app',
  '#hubspot-messages-iframe-container',
  '#drift-widget-container',
  '.crisp-client',
  '#launcher',
  'iframe[title*="chat" i]',
  '[class*="chat-widget" i]',
  '#zsiq_float',
  '.zopim',
].join('\n');

export const DEFAULT_SETTINGS: Settings = {
  language: 'auto',
  toolbarClick: 'menu',
  quality: 2,
  engine: 'auto',
  cdpStrategy: 'scroll',
  maxTileHeight: 8192,
  stickyMode: 'once',
  hideCookieBanners: true,
  hideChatWidgets: true,
  cookieSelectors: DEFAULT_COOKIE_SELECTORS,
  chatSelectors: DEFAULT_CHAT_SELECTORS,
  colorScheme: 'asis',
  lazyPrepass: true,
  maxWaitMs: 3000,
  maxHeightCss: 30000,
  fullWidth: false,
  maxSegmentHeight: 8000,
  segmentOverlap: 0,
  multiPart: 'separate',
  imageFormat: 'png',
  lossyQuality: 0.92,
  pdfPageSize: 'fit',
  pdfMargins: 'none',
  pdfOrientation: 'auto',
  pdfSmaller: false,
  pdfStamp: false,
  imageStamp: 'none',
  stampDate: 'datetime',
  downloadFormat: 'png',
  ocrMode: 'auto',
  ocrLanguages: ['eng'],
  ocrThreshold: false,
  ocrWholeImage: 'auto',
  filenameTemplate: '{title}_{date}_{time}_{part}',
  downloadFolder: 'Hushshot',
  saveAs: false,
  autoDownload: false,
  copyFit: false,
  openPreview: true,
  recordMic: false,
  recordTabAudio: true,
  recordCountdown: true,
  recordQuality: '1440p',
  recordMaxMinutes: 60,
  recordFps: 30,
  recordFile: 'mp4',
  recordWebcam: false,
  recordCamPos: 'br',
  recordCamSize: 'm',
  recordCamBlur: true,
};

/** Settings shown under General; everything else is Advanced (and reset separately). */
export const GENERAL_KEYS = [
  'language',
  'toolbarClick',
  'quality',
  'hideCookieBanners',
  'hideChatWidgets',
  'stickyMode',
  'downloadFormat',
  'pdfPageSize',
  'ocrMode',
  'downloadFolder',
  'imageStamp',
  'saveAs',
  'autoDownload',
  'copyFit',
  'recordMic',
  'recordTabAudio',
  'recordCountdown',
  'recordQuality',
  'recordMaxMinutes',
  'recordFps',
  'recordFile',
  'recordWebcam',
  'recordCamPos',
  'recordCamSize',
  'recordCamBlur',
] as const satisfies readonly (keyof Settings)[];

export function advancedDefaults(): Partial<Settings> {
  const out: Partial<Settings> = { ...DEFAULT_SETTINGS };
  for (const k of GENERAL_KEYS) delete out[k];
  return out;
}

/** Language packs shipped in /ocr/lang. Add more by dropping *.traineddata.gz there and rebuilding. */
export const BUNDLED_OCR_LANGUAGES = ['eng'];

const pick = <T>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string, maxLen = 4000): string =>
  typeof v === 'string' ? v.slice(0, maxLen) : fallback;

/** Coerce untrusted input (storage, imported JSON) into valid settings. */
export function sanitizeSettings(input: unknown): Settings {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const langs = Array.isArray(i.ocrLanguages)
    ? i.ocrLanguages.filter((l): l is string => typeof l === 'string' && BUNDLED_OCR_LANGUAGES.includes(l))
    : d.ocrLanguages;
  const imageFormat = pick(i.imageFormat, ['png', 'jpeg', 'webp'] as const, d.imageFormat);
  return {
    language: pick(i.language, LANG_PREFS, d.language),
    toolbarClick: pick(i.toolbarClick, ['menu', 'capture'] as const, d.toolbarClick),
    quality: pick(i.quality, [1, 2, 3, 4] as const, d.quality),
    engine: pick(i.engine, ['auto', 'cdp', 'scroll'] as const, d.engine),
    cdpStrategy: pick(i.cdpStrategy, ['scroll', 'beyond'] as const, d.cdpStrategy),
    maxTileHeight: num(i.maxTileHeight, 1024, 16384, d.maxTileHeight),
    stickyMode: pick(i.stickyMode, ['once', 'hide', 'asis'] as const, d.stickyMode),
    hideCookieBanners: bool(i.hideCookieBanners, d.hideCookieBanners),
    hideChatWidgets: bool(i.hideChatWidgets, d.hideChatWidgets),
    cookieSelectors: str(i.cookieSelectors, d.cookieSelectors),
    chatSelectors: str(i.chatSelectors, d.chatSelectors),
    colorScheme: pick(i.colorScheme, ['asis', 'light', 'dark'] as const, d.colorScheme),
    lazyPrepass: bool(i.lazyPrepass, d.lazyPrepass),
    maxWaitMs: num(i.maxWaitMs, 0, 30000, d.maxWaitMs),
    maxHeightCss: num(i.maxHeightCss, 1000, 200000, d.maxHeightCss),
    fullWidth: bool(i.fullWidth, d.fullWidth),
    maxSegmentHeight: num(i.maxSegmentHeight, 500, 16000, d.maxSegmentHeight),
    segmentOverlap: pick(i.segmentOverlap, [0, 40, 80] as const, d.segmentOverlap),
    multiPart: pick(i.multiPart, ['separate', 'zip'] as const, d.multiPart),
    imageFormat,
    lossyQuality:
      typeof i.lossyQuality === 'number' && i.lossyQuality >= 0.5 && i.lossyQuality <= 1 ? i.lossyQuality : d.lossyQuality,
    // Until 0.9.0 this was `pdfPaper`, A4 unless changed: any other choice carries over.
    pdfPageSize: pick(i.pdfPageSize ?? (i.pdfPaper === 'a4' ? undefined : i.pdfPaper), ['fit', 'a4', 'letter', 'legal', 'continuous'] as const, d.pdfPageSize),
    pdfMargins: pick(i.pdfMargins, ['none', 'small', 'normal'] as const, d.pdfMargins),
    pdfOrientation: pick(i.pdfOrientation, ['auto', 'portrait', 'landscape'] as const, d.pdfOrientation),
    pdfSmaller: bool(i.pdfSmaller, d.pdfSmaller),
    pdfStamp: bool(i.pdfStamp, d.pdfStamp),
    imageStamp: pick(i.imageStamp, ['none', 'top', 'bottom'] as const, d.imageStamp),
    stampDate: pick(i.stampDate, ['datetime', 'date', 'iso', 'none'] as const, d.stampDate),
    saveAs: bool(i.saveAs, d.saveAs),
    autoDownload: bool(i.autoDownload, d.autoDownload),
    copyFit: bool(i.copyFit, d.copyFit),
    // Settings saved before downloadFormat existed carry their default image format over.
    downloadFormat: pick(i.downloadFormat, ['png', 'pdf', 'jpeg', 'webp'] as const, imageFormat),
    ocrMode: pick(i.ocrMode, ['auto', 'demand'] as const, d.ocrMode),
    ocrLanguages: langs.length ? langs : d.ocrLanguages,
    ocrThreshold: bool(i.ocrThreshold, d.ocrThreshold),
    ocrWholeImage: pick(i.ocrWholeImage, ['auto', 'always', 'never'] as const, d.ocrWholeImage),
    filenameTemplate: str(i.filenameTemplate, d.filenameTemplate, 200) || d.filenameTemplate,
    downloadFolder: str(i.downloadFolder, d.downloadFolder, 100).replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, ''),
    openPreview: bool(i.openPreview, d.openPreview),
    recordMic: bool(i.recordMic, d.recordMic),
    recordTabAudio: bool(i.recordTabAudio, d.recordTabAudio),
    recordCountdown: bool(i.recordCountdown, d.recordCountdown),
    recordQuality: pick(i.recordQuality, RECORD_QUALITIES, d.recordQuality),
    recordMaxMinutes: num(i.recordMaxMinutes, 1, 240, d.recordMaxMinutes),
    recordFps: pick(i.recordFps, [30, 60] as const, d.recordFps),
    recordFile: pick(i.recordFile, ['mp4', 'webm'] as const, d.recordFile),
    recordWebcam: bool(i.recordWebcam, d.recordWebcam),
    recordCamPos: pick(i.recordCamPos, ['br', 'bl', 'tr', 'tl'] as const, d.recordCamPos),
    recordCamSize: pick(i.recordCamSize, ['s', 'm', 'l'] as const, d.recordCamSize),
    recordCamBlur: bool(i.recordCamBlur, d.recordCamBlur),
  };
}

const KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(KEY);
  return sanitizeSettings(got[KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = sanitizeSettings({ ...(await loadSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}
