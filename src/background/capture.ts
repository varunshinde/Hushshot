import { geomForShot, planScrolls, type PlannedShot } from '../lib/capture/plan';
import { FILE_URL_MESSAGE, restrictionReason } from '../lib/capture/restricted';
import { broadcast } from '../lib/messages';
import { loadSettings, type Settings } from '../lib/settings';
import { deleteCapture, deleteLeftoverBlobs, newId, putBlob, putCapture } from '../lib/storage/db';
import type { CaptureMode, CaptureRecord, Interval, LayoutUnit, Rect, TileGeom, TileRef, Word } from '../lib/types';
import type { ScrollState } from '../content';
import type { FrameBox } from '../content/frames';
import { callContent, CaptureError, injectContent, type PageTarget } from './content-call';
import { CdpEngine } from './engines/cdp';
import { ScrollEngine } from './engines/scroll';
import { CaptureCancelled, type CaptureEngine } from './engines/types';
import { findFramedPage, holdFrames, placeFrame, stateInTab, type FramedPage, type FramePlace } from './frames';
import { autoSaveInOffscreen, finalizeInOffscreen } from './offscreen';
import { deleteLeftoverVideo } from '../record/store';
import { tc } from '../i18n/core';

export interface CaptureRequest {
  mode: CaptureMode;
  tabId?: number;
  /** Let the user click the scroll container before a full-page capture. */
  pickContainer?: boolean;
  /** Automation: skip the interactive pickers. */
  region?: Rect;
  elementSelector?: string;
  containerSelector?: string | null;
  /** Automation: cancel after this many tiles (tests the cleanup path). */
  cancelAfterTiles?: number;
  settings?: Partial<Settings>;
  openPreview?: boolean;
}

export type CaptureOutcome =
  | { ok: true; id: string; warnings: string[] }
  | { ok: false; cancelled?: boolean; error: string; code: string };

/** Max canvas side in Chrome; master width must fit one segment canvas. */
const MAX_CANVAS_SIDE = 16384;
const OVERLAP_CSS = { cdp: 24, scroll: 64 } as const;
const SETTLE_MS = { cdp: 40, scroll: 60 } as const;

let active: { tabId: number; since: number; cancelled: boolean } | null = null;

export function cancelActive(tabId?: number): boolean {
  if (!active || (tabId !== undefined && active.tabId !== tabId)) return false;
  active.cancelled = true;
  return true;
}

export function isCapturing(): boolean {
  return active !== null;
}

/** Delete stored files that belong to no capture or recording, leaving a running one alone. */
export async function cleanUp(): Promise<number> {
  const before = active?.since ?? Date.now();
  return (await deleteLeftoverBlobs(before)) + (await deleteLeftoverVideo(before));
}

async function pickEngine(s: Settings): Promise<{ engine: CaptureEngine; note?: string }> {
  if (s.engine === 'scroll') return { engine: new ScrollEngine() };
  const granted = await chrome.permissions.contains({ permissions: ['debugger'] });
  if (granted) return { engine: new CdpEngine() };
  return {
    engine: new ScrollEngine(),
    note: tc('warn.noDebugger'),
  };
}

async function resolveTab(tabId?: number): Promise<chrome.tabs.Tab> {
  if (tabId !== undefined) return chrome.tabs.get(tabId);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) throw new CaptureError(tc('bg.noTab'), 'no-tab');
  return tab;
}

/** Progress on the toolbar icon: nothing drawn on the page could stay out of the screenshot. */
function setBadge(tabId: number, text: string, color = '#b45309') {
  chrome.action.setBadgeBackgroundColor({ color, tabId }).catch(() => {});
  chrome.action.setBadgeText({ text, tabId }).catch(() => {});
}

/** The result page of a capture whose automatic download failed; it says so. */
export const openUnsaved = (id: string) => chrome.tabs.create({ url: chrome.runtime.getURL(`/preview.html?id=${encodeURIComponent(id)}&unsaved=1`) });

/** A short-lived mark on the toolbar icon. */
export function flashBadge(tabId: number | undefined, text: string, color = '#1a7f37') {
  if (tabId === undefined) return;
  setBadge(tabId, text, color);
  setTimeout(() => setBadge(tabId, ''), 3000);
}

export async function runCapture(req: CaptureRequest): Promise<CaptureOutcome> {
  if (active) return { ok: false, error: 'A capture is already running.', code: 'busy' };
  let tab: chrome.tabs.Tab;
  try {
    tab = await resolveTab(req.tabId);
  } catch (e) {
    return { ok: false, error: (e as Error).message, code: 'no-tab' };
  }
  const tabId = tab.id!;
  active = { tabId, since: Date.now(), cancelled: false };
  setBadge(tabId, '…');
  let failed = false;
  try {
    const id = await capture(tab, req);
    return { ok: true, id, warnings: [] };
  } catch (e) {
    if (e instanceof CaptureCancelled) return { ok: false, cancelled: true, error: tc('bg.cancelled'), code: 'cancelled' };
    failed = true;
    const code = e instanceof CaptureError ? e.code : 'error';
    return { ok: false, error: (e as Error).message ?? String(e), code };
  } finally {
    active = null;
    if (failed) {
      setBadge(tabId, '!', '#b3261e');
      setTimeout(() => setBadge(tabId, ''), 4000);
    } else setBadge(tabId, '');
  }
}

async function capture(tab: chrome.tabs.Tab, req: CaptureRequest): Promise<string> {
  const tabId = tab.id!;
  const settings = { ...(await loadSettings()), ...req.settings } as Settings;
  const fileAccess = await chrome.extension.isAllowedFileSchemeAccess();
  const blocked = restrictionReason(tab.url, fileAccess);
  if (blocked) throw new CaptureError(blocked, blocked === FILE_URL_MESSAGE() ? 'file-access' : 'restricted');

  // Where the content scrolls: the page itself, or a frame in it (found below).
  let page: PageTarget = { tabId };
  let framed: FramedPage | null = null;
  await injectContent(page);
  const checkCancel = () => {
    if (active?.cancelled) throw new CaptureCancelled();
  };

  // 1. Interactive selection (before any page changes).
  let mode = req.mode;
  if (mode === 'region') {
    const ok = req.region ? await callContent(page, 'useRegion', req.region) : await callContent(page, 'selectRegion');
    if (!ok) throw new CaptureCancelled();
  } else if (mode === 'element') {
    const ok = req.elementSelector ? await callContent(page, 'useElement', req.elementSelector) : await callContent(page, 'selectElement');
    if (!ok) throw new CaptureCancelled();
  } else if (mode === 'full' && req.containerSelector !== undefined) {
    await callContent(page, 'usePickedContainer', req.containerSelector);
  } else if (mode === 'full' && req.pickContainer) {
    const ok = await callContent(page, 'pickContainer');
    if (!ok) throw new CaptureCancelled();
  }
  checkCancel();

  const { engine, note } = await pickEngine(settings);
  const warnings: string[] = note ? [note] : [];
  const id = newId();
  const tiles: TileRef[] = [];
  const geoms: TileGeom[] = [];
  let tileBytes = 0;
  let scale = 0;
  let target: Rect;
  let words: Word[] = [];
  let forbidden: Interval[] = [];
  let ocrRegions: Rect[] = [];
  let units: LayoutUnit[] = [];

  // Each tile is saved while the page moves to the next one.
  let saving: Promise<void> = Promise.resolve();
  let complete = false;
  try {
    await engine.begin(tabId, tab.windowId, settings);
    const hide = [
      ...(settings.hideCookieBanners ? settings.cookieSelectors.split('\n') : []),
      ...(settings.hideChatWidgets ? settings.chatSelectors.split('\n') : []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    let frameNote: string | null = null;
    let refit = false;
    if (mode === 'full') {
      const found = await findFramedPage(tabId, engine instanceof CdpEngine ? engine : null);
      framed = found.framed;
      if (found.unreachable && engine.kind === 'scroll') frameNote = tc('warn.frameNeedsSharp', { label: found.unreachable });
      if (framed) {
        page = framed.page;
        refit = (await holdFrames(framed, engine instanceof CdpEngine ? engine : null)).refit;
      }
    }
    const prep = await callContent(page, 'prepare', {
      mode,
      stickyMode: settings.stickyMode,
      hideSelectors: hide,
      lazyPrepass: settings.lazyPrepass,
      maxWaitMs: settings.maxWaitMs,
      maxHeightCss: settings.maxHeightCss,
    });
    if (framed && prep.rootKind === 'document') warnings.push(tc('warn.innerScroller', { label: framed.label }));
    else if (frameNote && prep.rootKind === 'document' && prep.maxScroll.y < 4) warnings.push(frameNote);
    warnings.push(...prep.warnings);
    if (prep.cancelled) throw new CaptureCancelled();
    checkCancel();

    let place: FramePlace | null = null;
    if (framed) {
      const boxes = await Promise.all(framed.hosts.map((host) => callContent(host, 'frameBox')));
      if (boxes.some((b) => !b)) throw new CaptureError(tc('bg.noPageResult'), 'page');
      place = placeFrame(boxes as FrameBox[]);
    }
    const inTab = (st: ScrollState) => (place ? stateInTab(st, place) : st);
    const dpr = place?.dpr ?? prep.dpr;
    const start = inTab(await callContent(page, 'scrollState'));
    if (mode === 'visible') {
      target = { x: start.x + start.view.offsetX, y: start.y + start.view.offsetY, width: start.view.width, height: start.view.height };
    } else if (mode === 'full') {
      target = { x: 0, y: 0, width: settings.fullWidth ? prep.content.width : prep.window.width, height: prep.content.height };
    } else {
      const sel = prep.selection;
      if (!sel) throw new CaptureError(tc('bg.nothingSelected'), 'selection');
      target = { ...sel, height: Math.min(sel.height, settings.maxHeightCss) };
      if (sel.height > settings.maxHeightCss) warnings.push(tc('warn.selectionCapped', { max: settings.maxHeightCss }));
    }
    const zoomed = refit ? await chrome.tabs.getZoom(tabId) : 1;
    if (refit && dpr / zoomed < settings.quality - 0.01) warnings.push(tc('warn.frameQuality', { scale: Math.round((dpr / zoomed) * 100) / 100 }));
    // The page's own pixel ratio already includes the capture quality and the browser zoom.
    const estScale = dpr;
    if (target.width * estScale > MAX_CANVAS_SIDE) {
      target.width = Math.floor(MAX_CANVAS_SIDE / estScale);
      warnings.push(tc('warn.widthLimited', { width: target.width }));
    }

    const maxStepCss = Math.floor(settings.maxTileHeight / estScale);
    const beyond = engine.kind === 'cdp' && settings.cdpStrategy === 'beyond' && prep.rootKind === 'document' && mode !== 'visible' && !framed;
    let shots: (PlannedShot & { clip?: Rect })[];
    if (beyond) {
      shots = [];
      for (let y = target.y, row = 0; y < target.y + target.height; y += maxStepCss, row++) {
        shots.push({ row, col: 0, x: 0, y: 0, clip: { x: target.x, y, width: target.width, height: Math.min(maxStepCss, target.y + target.height - y) } });
      }
    } else {
      shots = planScrolls({
        target,
        window: start.view,
        maxScroll: prep.maxScroll,
        current: { x: start.x, y: start.y },
        overlap: mode === 'visible' ? 0 : OVERLAP_CSS[engine.kind],
        maxStepHeight: maxStepCss,
      });
    }
    const lastRow = Math.max(...shots.map((s) => s.row));
    // Loading lazy content left the page at the bottom: take the tiles on the way
    // back up, so the page sweeps down once and up once instead of jumping.
    if (prep.atEnd && !beyond) shots.sort((a, b) => b.row - a.row || a.col - b.col);
    let firstScroll = { x: start.x, y: start.y };
    let lastScroll = firstScroll;

    for (let i = 0; i < shots.length; i++) {
      checkCancel();
      if (req.cancelAfterTiles !== undefined && i >= req.cancelAfterTiles) {
        active!.cancelled = true;
        checkCancel();
      }
      const s = shots[i];
      const st = inTab(
        beyond
          ? await callContent(page, 'scrollState')
          : await callContent(page, 'scrollTo', s.x, s.y, mode === 'visible' ? 0 : SETTLE_MS[engine.kind]),
      );
      if (st.cancelled) active!.cancelled = true;
      checkCancel();
      if (!beyond) await callContent(page, 'setTileState', s.row, lastRow);
      else if (i === 0) await callContent(page, 'setTileState', 0, 0);
      if (s.row === 0) firstScroll = { x: st.x, y: st.y };
      if (s.row === lastRow) lastScroll = { x: st.x, y: st.y };
      const shotH = Math.min(st.view.height, maxStepCss);
      const shot = await engine.shoot({
        view: { ...st.view, height: shotH },
        docClip: s.clip,
      });
      if (!scale) {
        // innerWidth is rounded on zoomed pages, so prefer the page's exact pixel ratio when they agree.
        scale = shot.width / (s.clip?.width ?? st.innerWidth);
        if (Math.abs(scale / dpr - 1) < 0.01) scale = dpr;
        // Snap tiny float errors (e.g. 1.9999) but keep genuine fractional zoom scales.
        if (Math.abs(scale - Math.round(scale)) < 0.01) scale = Math.round(scale);
      }
      const key = `${id}/t${i}`;
      await saving;
      saving = putBlob(key, new Blob([shot.bytes as BlobPart], { type: 'image/png' }));
      saving.catch(() => {}); // reported by the await above or below
      tiles.push({ key, width: shot.width, height: shot.height });
      tileBytes += shot.bytes.length;
      const geom = s.clip
        ? geomForShot(
            { tile: i, row: s.row, col: 0, contentX: s.clip.x, contentY: s.clip.y, width: s.clip.width, height: s.clip.height, originX: 0, originY: 0, imageWidth: shot.width, imageHeight: shot.height },
            target,
            scale,
          )
        : geomForShot(
            {
              tile: i,
              row: s.row,
              col: s.col,
              contentX: st.x + st.view.offsetX,
              contentY: st.y + st.view.offsetY,
              width: st.view.width,
              height: shotH,
              originX: shot.originX,
              originY: shot.originY,
              imageWidth: shot.width,
              imageHeight: shot.height,
            },
            target,
            scale,
          );
      if (geom) geoms.push(geom);
      broadcast({ type: 'capture-progress', tabId, stage: 'tiles', progress: (i + 1) / shots.length });
      setBadge(tabId, `${Math.min(99, Math.round(((i + 1) / shots.length) * 100))}%`);
    }

    await saving;
    checkCancel();
    const text = await callContent(page, 'collectText', { target, firstScroll, lastScroll });
    words = text.words.map((w) => ({
      text: w.t,
      x: w.x * scale,
      y: w.y * scale,
      w: w.w * scale,
      h: w.h * scale,
      source: 'dom' as const,
      conf: 100,
      line: w.line,
      block: w.block,
      tag: w.tag,
      ...(w.cont !== undefined && { cont: w.cont }),
    }));
    forbidden = text.forbidden.map(([a, b]) => [a * scale, b * scale] as Interval);
    units = text.units.map((u) => ({ kind: u.kind, x: u.x * scale, y: u.y * scale, width: u.width * scale, height: u.height * scale }));
    ocrRegions = text.ocrRegions.map((r) => ({ x: r.x * scale, y: r.y * scale, width: r.width * scale, height: r.height * scale }));
    complete = geoms.length > 0;
  } finally {
    await saving.catch(() => {}); // so the cleanup below finds every tile
    await callContent(page, 'restore').catch(() => {});
    // Without a frame this still clears a marker left by a search that failed.
    for (const host of [...(framed?.hosts ?? [{ tabId }])].reverse()) await callContent(host, 'releaseFrame').catch(() => {});
    await engine.end().catch(() => {});
    // Cancelled or failed: keep none of its pictures.
    if (!complete) await deleteCapture(id).catch(() => {});
  }

  if (!geoms.length) throw new CaptureError(tc('bg.emptyArea'), 'empty');
  const width = Math.round(target.width * scale);
  const height = Math.round(target.height * scale);
  const rec: CaptureRecord = {
    id,
    createdAt: Date.now(),
    url: tab.url ?? '',
    title: tab.title ?? 'Untitled',
    mode,
    engine: engine.kind,
    scale,
    dpi: Math.round(96 * scale * 100) / 100,
    width,
    height,
    tiles,
    geoms,
    placements: [],
    forbidden,
    units,
    ocrRegions,
    words,
    crop: null,
    splits: null,
    pdfBreaks: null,
    warnings,
    status: 'finalizing',
    ocr: { status: 'pending', progress: 0 },
    sourceTabId: tabId,
    tileBytes,
  };
  try {
    await putCapture(rec);
    await finalizeInOffscreen(id, settings);
  } catch (e) {
    // It can't be opened without this step, so don't leave it behind.
    await deleteCapture(id).catch(() => {});
    throw e;
  }
  if (settings.autoDownload) {
    const started = await autoSaveInOffscreen(id, settings).then(
      () => true,
      () => false,
    );
    if (!started) {
      await openUnsaved(id);
      return id;
    }
    // Nothing to look at, unless something about the capture needs attention.
    if (!warnings.length) return id;
  }
  if (req.openPreview ?? settings.openPreview) {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`/preview.html?id=${encodeURIComponent(id)}`), index: tab.index + 1, openerTabId: tabId });
  }
  return id;
}
