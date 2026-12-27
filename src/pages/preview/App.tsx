import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  exportArea,
  exportFiles,
  pdfBreaks,
  planSplits,
  renderCopy,
  type ExportedFile,
  type ExportFormat,
  type SplitPlan,
} from '../../lib/export/exporter';
import { buildFilename } from '../../lib/export/filename';
import { saveFile } from '../../lib/export/save';
import {
  clampZoom,
  fitPageZoom,
  fitWidthZoom,
  isWholeImage,
  percentOf,
  roundRect,
  sliderOf,
  stepZoom,
  zoomLimits,
  zoomOfSlider,
} from '../../lib/geometry/view';
import { TileSource } from '../../lib/image/render';
import { onEvent, sendToBackground } from '../../lib/messages';
import { loadSettings, saveSettings, type Settings } from '../../lib/settings';
import { deleteCapture, getBlob, getCapture, updateCapture } from '../../lib/storage/db';
import { toMarkdown, toPlainText, wordsForArea, wordsInRect } from '../../lib/text/words';
import type { CaptureRecord, PageBreak, Rect, Word } from '../../lib/types';
import { fmtBytes, fmtDate, fmtPx } from '../shared/format';
import { PrivacyNote, usePrivacyNote } from '../shared/PrivacyNote';
import { ReviewPrompt, useReview } from '../shared/ReviewPrompt';
import { noteError } from '../../lib/review';
import { IconChevron, IconUp, IconClose, IconCopy, IconCrop, IconDownload, IconHand, IconMinus, IconMore, IconPlus, IconSelectText, IconText } from '../shared/icons';
import { Viewer, type Tool } from './Viewer';
import { exportWords } from '../../annotate/apply';
import { findRanges, indexWords, matchBoxes, onSearchPassed, searchableWords, searchTerms } from '../../lib/text/search';
import { redactions } from '../../annotate/model';
import { AnnotateBar } from '../../annotate/ui/AnnotateBar';
import { AnnotateLayer } from '../../annotate/ui/AnnotateLayer';
import { IconPen, IconUndo } from '../../annotate/ui/icons';
import { PrivatePanel } from '../../annotate/ui/PrivatePanel';
import { useAnnotations } from '../../annotate/ui/state';
import { composedFits, composes } from '../../edition';
import { useEdition } from './edition';
import { t } from '../../i18n/t';
import { qualityLabel } from '../shared/labels';

type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

const FORMATS: { f: ExportFormat; name: string; hint: () => string }[] = [
  { f: 'png', name: 'PNG', hint: () => t('pv.fmt.png') },
  { f: 'pdf', name: 'PDF', hint: () => t('pv.fmt.pdf') },
  { f: 'jpeg', name: 'JPEG', hint: () => t('pv.fmt.jpeg') },
  { f: 'webp', name: 'WebP', hint: () => t('pv.fmt.webp') },
];
const FORMAT_NAME = Object.fromEntries(FORMATS.map((x) => [x.f, x.name])) as Record<ExportFormat, string>;

/** Settings that move page breaks; changing one resets breaks the user dragged, except their own in a PDF. */
const BREAK_KEYS: (keyof Settings)[] = ['maxSegmentHeight', 'segmentOverlap', 'pdfPageSize', 'pdfMargins', 'pdfOrientation', 'pdfStamp'];

const VIEW_PAD = 24;

/** Saves files made by one click. False when the user cancelled. Only a single file asks where to go. */
async function download(files: ExportedFile[], s: Settings): Promise<boolean> {
  const ask = s.saveAs && files.length === 1;
  for (const f of files) if (!(await saveFile(f, { folder: s.downloadFolder, ask }))) return false;
  return true;
}

const ERROR_HELP = ['restricted', 'busy', 'no-tab', 'missing'];

function ErrorPage({ code, message }: { code: string; message: string }) {
  // Something really went wrong (not just a page Chrome keeps off limits): no asking for a rating for a while.
  useEffect(() => {
    if (!ERROR_HELP.includes(code)) noteError().catch(() => {});
  }, [code]);
  return (
    <main class="error-page">
      <img src="/icons/icon-48.png" width="40" height="40" alt="" />
      <h1>{t(code === 'restricted' ? 'pv.err.restricted.title' : code === 'missing' ? 'pv.err.missing.title' : 'pv.err.failed.title')}</h1>
      <p class={`notice ${code === 'restricted' ? 'warn' : 'err'}`} role="alert">
        {message}
      </p>
      <p class="muted">{t(ERROR_HELP.includes(code) ? (`pv.err.${code}` as 'pv.err.busy') : 'pv.err.other')}</p>
    </main>
  );
}

export function App() {
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const errCode = params.get('error');
  if (errCode) return <ErrorPage code={errCode} message={params.get('message') ?? t('pv.err.unknown')} />;
  if (!id) return <ErrorPage code="missing" message={t('pv.err.noneSelected')} />;
  return <Preview id={id} />;
}

/** Small anchored popover that closes on outside click or Escape. */
function Popover({ open, onClose, children, align = 'right' }: { open: boolean; onClose: () => void; children: ComponentChildren; align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => !ref.current?.parentElement?.contains(e.target as Node) && onClose();
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);
  if (!open) return null;
  return (
    <div ref={ref} class={`popover ${align}`} role="menu">
      {children}
    </div>
  );
}

function Preview({ id }: { id: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [urls, setUrls] = useState<string[]>([]);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [customZ, setCustomZ] = useState(1);
  const [vp, setVp] = useState({ w: 800, h: 600 });
  const [tool, setTool] = useState<Tool>('pan');
  const [cropBox, setCropBox] = useState<Rect | null>(null);
  const [plan, setPlan] = useState<SplitPlan | null>(null);
  const [busy, setBusy] = useState<{ label: string; progress: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; kind?: 'err' } | null>(null);
  const [ocr, setOcr] = useState<{ progress: number; status: string } | null>(null);
  const [selRect, setSelRect] = useState<Rect | null>(null);
  const [menu, setMenu] = useState<'download' | 'more' | null>(null);
  const privacy = usePrivacyNote();
  const [panel, setPanel] = useState<string | null>(null);
  const [annotating, setAnnotating] = useState(false);
  const review = useReview(() => annotating || editing || !!busy || !!menu || privacy.show !== false || !!rec?.warnings.length);
  /** What was searched for in the list this capture was opened from, and the match on show. */
  const [find, setFind] = useState<{ query: string; at: number } | null>(null);
  /** PDF page breaks before each change made by hand. */
  const [undo, setUndo] = useState<(PageBreak[] | null)[]>([]);
  const edition = useEdition();
  const [rawRec, setRawRec] = useState<CaptureRecord | null | undefined>(undefined);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const tilesRef = useRef<TileSource | null>(null);
  const anchor = useRef<{ ix: number; iy: number; fx: number; fy: number } | null>(null);
  /** Zoom requested but not rendered yet, so quick successive pinch events compound correctly. */
  const pendingZ = useRef<number | null>(null);
  const dpr = window.devicePixelRatio || 1;
  const ed = useAnnotations(rawRec);
  // The editor holds the live annotations; everything that exports reads them from `rec`.
  const rec = useMemo(() => (rawRec && ed.doc ? { ...rawRec, edits: ed.doc } : rawRec), [rawRec, ed.doc]);

  const reload = useCallback(async () => {
    const r = await getCapture(id);
    setRawRec(r ?? null);
    return r;
  }, [id]);

  useEffect(() => {
    loadSettings().then(setSettings);
    reload();
    return onEvent((e) => {
      if ('id' in e && e.id !== id) return;
      if (e.type === 'capture-updated') reload();
      if (e.type === 'ocr-progress') setOcr({ progress: e.progress, status: e.status });
    });
  }, [id, reload]);

  // Tile images for display (blob URLs) and a decoder cache for export.
  const tileKeys = rec?.tiles.map((t) => t.key).join('|');
  useEffect(() => {
    if (!rec) return;
    let alive = true;
    const made: string[] = [];
    tilesRef.current?.close();
    tilesRef.current = new TileSource(rec);
    Promise.all(rec.tiles.map((t) => getBlob(t.key))).then((blobs) => {
      if (!alive) return;
      const u = blobs.map((b) => (b ? URL.createObjectURL(b) : ''));
      made.push(...u);
      setUrls(u);
    });
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [tileKeys]);

  useEffect(() => {
    if (rec?.ocr.status !== 'running') setOcr(null);
  }, [rec?.ocr.status]);

  // Viewport size, for the fit zoom levels.
  const ready = rec?.status === 'ready';
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => setVp({ w: Math.max(50, el.clientWidth - 2 * VIEW_PAD), h: Math.max(50, el.clientHeight - 2 * VIEW_PAD) });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  const format: ExportFormat = settings?.downloadFormat ?? 'png';
  const editing = tool === 'crop' && !!cropBox;

  // Page breaks for the current format and options.
  const planKey = rec && settings ? JSON.stringify([rec.crop, rec.splits, rec.pdfBreaks, rec.placements.length, format, settings.imageStamp !== 'none', ...BREAK_KEYS.map((k) => settings[k]), rec.words.length]) : '';
  useEffect(() => {
    if (!rec || !settings || rec.status !== 'ready' || !tilesRef.current) return;
    let alive = true;
    planSplits(rec, tilesRef.current, settings, format).then((p) => alive && setPlan(p));
    return () => {
      alive = false;
    };
  }, [planKey, format === 'pdf' ? rec?.edits : null]);

  const full: Rect = rec ? { x: 0, y: 0, width: rec.width, height: rec.height } : { x: 0, y: 0, width: 1, height: 1 };
  const area = rec ? exportArea(rec) : full;
  const view = editing ? full : area;
  const fitW = fitWidthZoom(vp.w, view.width, dpr);
  const fitP = fitPageZoom(vp.w, vp.h, view.width, view.height, dpr);
  const limits = zoomLimits(fitP, dpr);
  const z = zoomMode === 'fit-width' ? fitW : zoomMode === 'fit-page' ? fitP : clampZoom(customZ, limits);
  const zRef = useRef(z);
  zRef.current = z;

  /** Zoom to `next`, keeping the image point under (fx, fy) in place (default: viewport centre). */
  const zoomTo = useCallback((next: number, fx?: number, fy?: number) => {
    const el = viewportRef.current;
    const canvas = el?.querySelector('.canvas');
    if (el && canvas) {
      const vr = el.getBoundingClientRect();
      const x = fx ?? vr.left + vr.width / 2;
      const y = fy ?? vr.top + vr.height / 2;
      if (anchor.current) {
        // Still waiting for the previous zoom to render: keep its image point.
        anchor.current.fx = x;
        anchor.current.fy = y;
      } else {
        const cr = canvas.getBoundingClientRect();
        anchor.current = { ix: (x - cr.left) / zRef.current, iy: (y - cr.top) / zRef.current, fx: x, fy: y };
      }
    }
    pendingZ.current = next;
    setCustomZ(next);
    setZoomMode('custom');
  }, []);

  useLayoutEffect(() => {
    const a = anchor.current;
    const el = viewportRef.current;
    const canvas = el?.querySelector('.canvas');
    anchor.current = null;
    pendingZ.current = null;
    if (!a || !el || !canvas) return;
    const cr = canvas.getBoundingClientRect();
    el.scrollLeft += cr.left + a.ix * z - a.fx;
    el.scrollTop += cr.top + a.iy * z - a.fy;
  }, [z]);

  // Trackpad pinch and Ctrl/⌘ + wheel zoom around the pointer (Chrome reports pinch as a ctrl-wheel).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01));
      zoomTo(clampZoom((pendingZ.current ?? zRef.current) * factor, limitsRef.current), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ready]);
  const limitsRef = useRef(limits);
  limitsRef.current = limits;

  // This page also opens when an automatic download failed: say so.
  useEffect(() => {
    if (ready && settings && new URLSearchParams(location.search).has('unsaved')) {
      history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
      flash(t('pv.autoFailed'), 'err');
    }
  }, [ready, !!settings]);

  useEffect(() => onSearchPassed(id, (query) => setFind({ query, at: 0 })), [id]);
  const matches = useMemo(() => {
    if (!rec || !find) return [];
    const words = searchableWords(rec);
    const idx = indexWords(words);
    return findRanges(idx.hay, searchTerms(find.query)).map((r) => matchBoxes(idx, words, r));
  }, [rec?.words, rec?.edits, rec?.crop, find?.query]);
  const showMatches = !!find && matches.length > 0 && !annotating && !editing;
  const matchAt = Math.min(find?.at ?? 0, Math.max(0, matches.length - 1));
  const stepMatch = (d: 1 | -1) => setFind((f) => f && { ...f, at: (matchAt + d + matches.length) % matches.length });
  useEffect(() => {
    const el = viewportRef.current;
    const canvas = el?.querySelector('.canvas');
    const box = showMatches ? matches[matchAt][0] : undefined;
    if (!el || !canvas || !box) return;
    const vr = el.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    el.scrollLeft += cr.left + (box.x + box.width / 2 - view.x) * z - (vr.left + vr.width / 2);
    el.scrollTop += cr.top + (box.y + box.height / 2 - view.y) * z - (vr.top + vr.height / 2);
  }, [showMatches, matchAt, matches, ready, vp.w]);

  const selection: Word[] = useMemo(() => (rec && selRect ? wordsInRect(exportWords(rec), selRect) : []), [rec?.words, rec?.edits, selRect]);

  const flash = (text: string, kind?: 'err') => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), kind ? 6000 : 2500);
  };

  const guard = async (label: string, fn: (progress: (p: number) => void) => Promise<void>) => {
    setBusy({ label, progress: 0 });
    try {
      await fn((progress) => setBusy({ label, progress }));
    } catch (e) {
      flash(t('pv.failed', { action: label, error: (e as Error).message }), 'err');
      review.failed();
    } finally {
      setBusy(null);
    }
  };

  const startCrop = () => {
    if (!rec) return;
    setCropBox(rec.crop ?? { x: 0, y: 0, width: rec.width, height: rec.height });
    setTool('crop');
    setSelRect(null);
    setZoomMode('fit-page');
    requestAnimationFrame(() => viewportRef.current?.scrollTo(0, 0));
  };
  const cancelCrop = () => {
    setCropBox(null);
    setTool('pan');
    setZoomMode('fit-width');
  };
  const finishCrop = async () => {
    if (!rec || !cropBox) return;
    const box = roundRect(cropBox, rec);
    const crop = isWholeImage(box, rec) ? null : box;
    await updateCapture(id, (r) => void ((r.crop = crop), (r.splits = null), (r.pdfBreaks = null)));
    await reload();
    setCropBox(null);
    setTool('pan');
    setZoomMode('fit-width');
    requestAnimationFrame(() => viewportRef.current?.scrollTo(0, 0));
    flash(crop ? t('pv.croppedTo', { size: fmtPx(crop.width, crop.height) }) : t('pv.showingWhole'));
  };
  const removeCrop = async () => {
    await updateCapture(id, (r) => void ((r.crop = null), (r.splits = null), (r.pdfBreaks = null)));
    await reload();
    flash(t('pv.cropRemoved'));
  };

  const copySelection = useCallback(async () => {
    if (!selection.length) return;
    await navigator.clipboard.writeText(toPlainText(selection));
    flash(t('pv.copiedWords', { count: selection.length }));
  }, [selection]);

  // Actions below need the loaded record; keyboard handling refers to them through a ref.
  const actions = useRef({ download: () => {}, copyImage: () => {}, copyText: () => {}, undoBreak: () => {} });

  // Rebuilt every render so it always sees current state; attached once below.
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  {
    const onKey = (e: KeyboardEvent) => {
      if (review.open) return;
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (annotating && rec) {
        if (ed.onKey(e, rec.scale)) return;
        if (e.key === 'Escape' && !mod) return void (setAnnotating(false), setPanel(null));
        if (!mod && ['c', 'h', 't', 'v'].includes(e.key.toLowerCase())) return;
      }
      if (editing) {
        if (e.key === 'Escape') return cancelCrop();
        if (e.key === 'Enter') return void finishCrop();
      }
      if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        return zoomTo(stepZoom(zRef.current, 1, dpr, limitsRef.current));
      }
      if (mod && e.key === '-') {
        e.preventDefault();
        return zoomTo(stepZoom(zRef.current, -1, dpr, limitsRef.current));
      }
      if (mod && e.key === '0') {
        e.preventDefault();
        return setZoomMode('fit-width');
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'z' && format === 'pdf') {
        e.preventDefault();
        return actions.current.undoBreak();
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        return actions.current.download();
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        return actions.current.copyText();
      }
      if (mod && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
        e.preventDefault();
        return selection.length ? void copySelection() : actions.current.copyImage();
      }
      if (mod || e.altKey) return;
      if (e.key === 'Escape') return menu ? setMenu(null) : selRect ? setSelRect(null) : setFind(null);
      if (e.key === 'Enter' && showMatches && !(e.target as HTMLElement).closest('button, a, summary, [role=slider]')) return stepMatch(e.shiftKey ? -1 : 1);
      if (e.key === '+' || e.key === '=') zoomTo(stepZoom(zRef.current, 1, dpr, limitsRef.current));
      else if (e.key === '-') zoomTo(stepZoom(zRef.current, -1, dpr, limitsRef.current));
      else if (e.key === '0' || e.key === 'w') setZoomMode('fit-width');
      else if (e.key === 'f') setZoomMode('fit-page');
      else if (e.key === '1') zoomTo(1 / dpr);
      else if (e.key === 'h' || e.key === 'v') setTool('pan');
      else if (e.key === 't') setTool('select');
      else if (e.key === 'c' && !editing) startCrop();
    };
    onKeyRef.current = onKey;
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (rec === undefined || !settings) return <main class="loading muted">{t('pv.loading')}</main>;
  if (rec === null) return <ErrorPage code="missing" message={t('pv.err.gone')} />;
  if (rec.status !== 'ready') return <main class="loading muted">{t('pv.preparing')}</main>;

  const update = async (patch: Partial<Settings>) => {
    setSettings(await saveSettings(patch));
    if (!(rec.splits || rec.pdfBreaks) || !BREAK_KEYS.some((k) => k in patch)) return;
    // PDF breaks the user placed themselves still make sense on another page size.
    const own = pdfBreaks(rec)?.filter((b) => b.own) ?? [];
    setUndo([]);
    await updateCapture(id, (r) => void ((r.splits = null), (r.pdfBreaks = own.length ? own : null))).then(reload);
  };
  /** Breaks placed by hand in the current format. */
  const handBreaks = format === 'pdf' ? pdfBreaks(rec) : rec.splits;
  const setPdfBreaks = (next: PageBreak[] | null) => updateCapture(id, (r) => void (r.pdfBreaks = next)).then(reload);
  const movePdfBreak = (i: number, y: number) => {
    const now = pdfBreaks(rec);
    const own = new Set(now?.filter((b) => b.own).map((b) => b.y));
    const cuts = plan?.cuts ?? [];
    setUndo([...undo, now]);
    // Pages above stay as they are, and so do breaks the user placed further down; the rest is planned again.
    void setPdfBreaks([
      ...cuts.slice(0, i).map((c) => ({ y: c, own: own.has(c) })),
      { y, own: true },
      ...cuts.slice(i + 1).filter((c) => own.has(c) && c > y).map((c) => ({ y: c, own: true })),
    ]);
  };
  const undoBreak = () => {
    if (!undo.length) return;
    void setPdfBreaks(undo[undo.length - 1]);
    setUndo(undo.slice(0, -1));
  };
  const segs = plan?.segments ?? [];
  const words = wordsForArea(exportWords(rec), area);
  const composed = composes(rec);
  const canCopyImage = !composed || !!composedFits(rec, area);
  const hasRedactions = redactions(rec.edits).length > 0;
  const startAnnotating = () => {
    setAnnotating(true);
    setTool('pan');
    setSelRect(null);
    if (panel === 'options') setPanel(null);
  };
  const ectx = { rec, area, tiles: tilesRef.current, editor: ed, settings, panel, setPanel, closeMenu: () => setMenu(null), guard, flash };

  const doExport = (f: ExportFormat = format) =>
    guard(t('pv.saving', { format: FORMAT_NAME[f] }), async (progress) => {
      const files = await exportFiles(rec, tilesRef.current!, settings, f, f === format ? plan : null, progress);
      if (!(await download(files, settings))) return;
      const chosen = settings.saveAs && files.length === 1;
      flash(chosen ? t('common.saved') : settings.downloadFolder ? t('pv.savedTo', { folder: settings.downloadFolder }) : t('pv.saved'));
      review.saved();
    });

  const pickFormat = async (f: ExportFormat) => {
    setMenu(null);
    if (f !== format) await update({ downloadFormat: f });
    doExport(f);
  };

  const copyImage = () =>
    canCopyImage
      ? guard(t('pv.copyImage'), async () => {
          const { canvas, scale } = await renderCopy(rec, tilesRef.current!, settings);
          const blob = await canvas.convertToBlob({ type: 'image/png' });
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          flash(scale < 1 ? t('pv.imageCopiedSmaller', { percent: Math.max(1, Math.round(scale * 100)) }) : t('pv.imageCopied'));
          review.saved();
        })
      : flash(t('pv.tooLargeToCopy'), 'err');

  const copyText = async () => {
    if (!words.length) return flash(t('pv.noText'), 'err');
    await navigator.clipboard.writeText(toPlainText(words));
    flash(t('pv.copiedWords', { count: words.length }));
    review.saved();
  };
  actions.current = { download: () => doExport(), copyImage, copyText, undoBreak };

  const exportText = (kind: 'txt' | 'md') =>
    guard(t('pv.exportText'), async () => {
      setMenu(null);
      const body = kind === 'md' ? toMarkdown(words, rec.title) : toPlainText(words);
      const name = buildFilename(settings.filenameTemplate, { title: rec.title, date: new Date(rec.createdAt), ext: kind });
      if (!(await download([{ name, blob: new Blob([body], { type: kind === 'md' ? 'text/markdown' : 'text/plain' }) }], settings))) return;
      flash(t(kind === 'md' ? 'pv.savedMd' : 'pv.savedTxt'));
      review.saved();
    });

  const vectorPdf = () =>
    guard(t('pv.vectorPdf'), async () => {
      setMenu(null);
      const key = await sendToBackground<string>({ target: 'background', type: 'print-pdf', id });
      const blob = await getBlob(key);
      if (!blob) throw new Error('PDF missing');
      if (await download([{ name: buildFilename(settings.filenameTemplate, { title: `${rec.title} (print)`, date: new Date(rec.createdAt), ext: 'pdf' }), blob }], settings)) review.saved();
    });

  const runOcr = () => {
    setMenu(null);
    sendToBackground({ target: 'background', type: 'ocr', id }).catch((e) => flash(String(e.message), 'err'));
  };

  const remove = async () => {
    setMenu(null);
    if (!confirm(t('pv.deleteConfirm'))) return;
    await deleteCapture(id);
    window.close();
  };

  const scaleText = `${Number(rec.scale.toFixed(2))}×`;
  const quality = rec.engine === 'cdp' ? ([1, 2, 3, 4].includes(rec.scale) ? qualityLabel(rec.scale as Settings['quality']) : scaleText) : t('pv.screenQuality', { scale: scaleText });
  const ocrNote = (() => {
    if (ocr) return t('pv.ocr.progress', { percent: Math.round(ocr.progress * 100) });
    if (rec.ocr.status === 'running') return t('pv.ocr.running');
    if (rec.ocr.status === 'error') return t('pv.ocr.failed');
    return '';
  })();
  const partsLabel = format === 'pdf' ? t('pv.pdfPages', { count: segs.length }) : segs.length > 1 && !composed ? t('pv.parts', { count: segs.length }) : t('pv.oneImage');
  const percent = Math.round(percentOf(z, dpr));
  const dateField = (
    <label>
      {t('opt.stampDate')}
      <select value={settings.stampDate} onChange={(e) => update({ stampDate: e.currentTarget.value as Settings['stampDate'] })}>
        <option value="datetime">{t('opt.stampDate.datetime')}</option>
        <option value="date">{t('opt.stampDate.date')}</option>
        <option value="iso">{t('opt.stampDate.iso')}</option>
        <option value="none">{t('opt.stampDate.none')}</option>
      </select>
    </label>
  );

  return (
    <div class="layout">
      <header class="top">
        <img class="logo" src="/icons/icon-32.png" width="24" height="24" alt="" />
        <div class="title">
          <h1 title={rec.title} dir="auto">{rec.title || t('common.untitled')}</h1>
          <p class="meta">
            <a href={rec.url} target="_blank" rel="noreferrer" class="url" title={rec.url} dir="ltr">
              {rec.url.replace(/^https?:\/\//, '')}
            </a>
            <span><bdi>{fmtPx(area.width, area.height)}</bdi></span>
            <span>{quality}</span>
            <span>{partsLabel}</span>
            <span title={fmtDate(rec.createdAt)}><bdi>{fmtDate(rec.createdAt)}</bdi></span>
            {ocrNote && <span class="ocr">{ocrNote}</span>}
          </p>
        </div>
        <div class="actions">
          <span class="split">
            <button class="primary" disabled={!!busy || !plan} onClick={() => doExport()} title={`${t('pv.download')} (⌘S)`}>
              <IconDownload /> {t('pv.downloadAs', { format: FORMAT_NAME[format] })}
            </button>
            <button class="primary" aria-label={t('pv.chooseFormat')} aria-haspopup="menu" aria-expanded={menu === 'download'} onClick={() => setMenu(menu === 'download' ? null : 'download')}>
              <IconChevron />
            </button>
            <Popover open={menu === 'download'} onClose={() => setMenu(null)}>
              {FORMATS.map((x) => (
                <button key={x.f} role="menuitem" class={x.f === format ? 'on' : ''} onClick={() => pickFormat(x.f)}>
                  <b>{x.name}</b>
                  <span>{x.hint()}</span>
                </button>
              ))}
              <hr />
              <button role="menuitem" onClick={() => (setMenu(null), setPanel('options'))}>
                <b>{t('pv.options.menu')}</b>
                <span>{t('pv.options.menuHint')}</span>
              </button>
            </Popover>
          </span>
          <button disabled={!!busy} onClick={copyImage} title={canCopyImage ? `${t('pv.copyImage')} (⌘C)` : t('pv.tooLargeShort')}>
            <IconCopy /> {t('pv.copyImage')}
          </button>
          <button disabled={!words.length} onClick={copyText} title={`${t('pv.copyAllText')} (⌘⇧C)`}>
            <IconText /> {t('pv.copyText')}
          </button>
          <span class="split">
            <button class="icon-only" aria-label={t('pv.more')} aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? null : 'more')}>
              <IconMore />
            </button>
            <Popover open={menu === 'more'} onClose={() => setMenu(null)}>
              <button role="menuitem" disabled={!words.length} onClick={() => exportText('txt')}>
                <b>{t('pv.saveTxt')}</b>
              </button>
              <button role="menuitem" disabled={!words.length} onClick={() => exportText('md')}>
                <b>{t('pv.saveMd')}</b>
                <span>{t('pv.saveMd.hint')}</span>
              </button>
              <button role="menuitem" disabled={rec.ocr.status === 'running' || !!ocr} onClick={runOcr}>
                <b>{t(rec.ocr.status === 'done' ? 'pv.ocr.again' : 'pv.ocr.run')}</b>
                <span>{t('pv.ocr.hint')}</span>
              </button>
              {rec.engine === 'cdp' && (
                <button
                  role="menuitem"
                  disabled={hasRedactions || !!rec.edits?.items.length}
                  onClick={vectorPdf}
                  title={t('pv.printPdf.title')}
                >
                  <b>{t('pv.printPdf')}</b>
                  <span>{t(hasRedactions ? 'pv.printPdf.redacted' : rec.edits?.items.length ? 'pv.printPdf.annotated' : 'pv.printPdf.hint')}</span>
                </button>
              )}
              {edition.menu(ectx)}
              <a role="menuitem" href={rec.url} target="_blank" rel="noreferrer" onClick={() => setMenu(null)}>
                <b>{t('pv.openOriginal')}</b>
              </a>
              <hr />
              <button role="menuitem" class="danger" onClick={remove}>
                <b>{t('pv.delete')}</b>
              </button>
            </Popover>
          </span>
        </div>
      </header>

      {privacy.show && <PrivacyNote onDone={privacy.dismiss} />}
      {rec.warnings.length > 0 && (
        <ul class="warnings">
          {rec.warnings.map((w, i) => (
            <li key={i} class="notice warn">
              {w}
            </li>
          ))}
        </ul>
      )}

      <div class={`toolbar${annotating && !editing ? ' annotating' : ''}`} role="toolbar" aria-label={t('pv.viewTools')}>
        {annotating && !editing ? (
          <AnnotateBar
            editor={ed}
            scale={rec.scale}
            onFindPrivate={() => setPanel(panel === 'private' ? null : 'private')}
          />
        ) : editing ? (
          <div class="crop-bar">
            <IconCrop />
            <span>
              <b>{t('pv.crop')}</b> · {fmtPx(cropBox!.width, cropBox!.height)}
              <span class="muted hint"> · {t('pv.crop.hint')}</span>
            </span>
            <button onClick={() => setCropBox({ ...full })}>{t('pv.crop.whole')}</button>
            <button onClick={cancelCrop}>{t('common.cancel')}</button>
            <button class="primary" onClick={finishCrop}>
              {t('pv.crop.done')}
            </button>
          </div>
        ) : (
          <>
            <div class="seg" role="group" aria-label={t('pv.tool')}>
              <button aria-pressed={tool === 'pan'} onClick={() => setTool('pan')} title={`${t('pv.move.title')} (H)`}>
                <IconHand /> {t('pv.move')}
              </button>
              <button aria-pressed={tool === 'select'} onClick={() => setTool('select')} title={`${t('pv.select.title')} (T)`}>
                <IconSelectText /> {t('pv.select')}
              </button>
              <button onClick={startCrop} title={`${t('pv.crop')} (C)`}>
                <IconCrop /> {t('pv.crop')}
              </button>
            </div>
            <button onClick={startAnnotating} title={t('pv.annotate.title')}>
              <IconPen /> {t('pv.annotate')}
            </button>
            {edition.toolbar(ectx)}
            {rec.crop && (
              <span class="chip">
                {t('pv.cropped')}
                <button onClick={startCrop}>{t('pv.cropped.edit')}</button>
                <button onClick={removeCrop}>{t('pv.cropped.remove')}</button>
              </span>
            )}
            {format === 'pdf' && undo.length > 0 && (
              <button class="icon-only flip-rtl" onClick={undoBreak} aria-label={t('ann.undo')} title={`${t('ann.undo')} (⌘Z)`}>
                <IconUndo />
              </button>
            )}
            {handBreaks && (
              <button
                onClick={() => (format === 'pdf' ? (setUndo([...undo, pdfBreaks(rec)]), setPdfBreaks(null)) : updateCapture(id, (r) => void (r.splits = null)).then(reload))}
                title={t('pv.resetBreaks.title')}
              >
                {t('pv.resetBreaks')}
              </button>
            )}
            {showMatches && (
              <span class="chip find" role="group" aria-label={t('pv.find', { query: find.query.trim() })} title={t('pv.find', { query: find.query.trim() })}>
                <span class="q" dir="auto">
                  {find.query.trim()}
                </span>
                <span class="n" role="status">
                  {t('pv.find.count', { n: matchAt + 1, total: matches.length })}
                </span>
                <button class="icon-only" onClick={() => stepMatch(-1)} aria-label={t('pv.find.prev')} title={`${t('pv.find.prev')} (⇧↵)`}>
                  <IconUp />
                </button>
                <button class="icon-only" onClick={() => stepMatch(1)} aria-label={t('pv.find.next')} title={`${t('pv.find.next')} (↵)`}>
                  <IconChevron />
                </button>
                <button class="icon-only" onClick={() => setFind(null)} aria-label={t('pv.find.close')} title={`${t('pv.find.close')} (Esc)`}>
                  <IconClose />
                </button>
              </span>
            )}
            {selection.length > 0 && <button onClick={copySelection}>{t('pv.copySelected', { count: selection.length })}</button>}
          </>
        )}
        {annotating && !editing ? (
          <button class="primary" onClick={() => (setAnnotating(false), setPanel(null), ed.setSelected(null))}>
            {t('pv.done')}
          </button>
        ) : (
          <span class="grow" />
        )}
        <div class="zoom" role="group" aria-label={t('pv.zoom')}>
          <button aria-pressed={zoomMode === 'fit-page'} onClick={() => setZoomMode('fit-page')} title={`${t('pv.fitPage.title')} (F)`}>
            {t('pv.fitPage')}
          </button>
          <button aria-pressed={zoomMode === 'fit-width'} onClick={() => setZoomMode('fit-width')} title={`${t('pv.fitWidth.title')} (0)`}>
            {t('pv.fitWidth')}
          </button>
          <button class="icon-only" onClick={() => zoomTo(stepZoom(z, -1, dpr, limits))} aria-label={t('pv.zoomOut')} title={`${t('pv.zoomOut')} (−)`}>
            <IconMinus />
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(sliderOf(z, limits) * 1000)}
            onInput={(e) => zoomTo(zoomOfSlider(Number(e.currentTarget.value) / 1000, limits))}
            aria-label={t('pv.zoom')}
            aria-valuetext={`${percent}%`}
          />
          <button class="icon-only" onClick={() => zoomTo(stepZoom(z, 1, dpr, limits))} aria-label={t('pv.zoomIn')} title={`${t('pv.zoomIn')} (+)`}>
            <IconPlus />
          </button>
          <button class="pct" onClick={() => zoomTo(1 / dpr)} title={`${t('pv.actualPixels')} (1)`}>
            {percent}%
          </button>
        </div>
      </div>

      <div class="body">
        {/* The image is laid out in its own coordinates, so it never mirrors for right-to-left languages. */}
        <section class="viewport" dir="ltr" ref={viewportRef} aria-label={t('pv.preview')}>
          <Viewer
            rec={rec}
            urls={urls}
            zoom={z}
            view={view}
            tool={annotating && !editing ? 'annotate' : tool}
            cropBox={editing ? cropBox : null}
            onCropBox={setCropBox}
            cuts={annotating ? [] : plan?.cuts ?? []}
            overlap={settings.segmentOverlap}
            selection={selection}
            selectRect={selRect}
            viewportRef={viewportRef}
            onCutsChange={(cuts) => updateCapture(id, (r) => void (r.splits = [...cuts].sort((a, b) => a - b))).then(reload)}
            pages={format === 'pdf' && plan?.pages ? { own: pdfBreaks(rec)?.filter((b) => b.own).map((b) => b.y) ?? [], planner: plan.pages, onMove: movePdfBreak } : undefined}
            onSelectRect={(r, final) => {
              setSelRect(r);
              if (final && r) {
                const ws = wordsInRect(exportWords(rec), r);
                if (ws.length) navigator.clipboard.writeText(toPlainText(ws)).then(() => flash(t('pv.copiedWords', { count: ws.length })));
              }
            }}
          >
            {showMatches &&
              matches.map((boxes, i) =>
                boxes.map((b, k) => (
                  <div
                    key={`m${i}.${k}`}
                    class={`match${i === matchAt ? ' now' : ''}`}
                    style={{ left: `${(b.x - view.x) * z - 2}px`, top: `${(b.y - view.y) * z - 1}px`, width: `${b.width * z + 4}px`, height: `${b.height * z + 2}px` }}
                  />
                )),
              )}
            {ed.doc && (
              <AnnotateLayer rec={rec} doc={ed.doc} view={view} zoom={z} active={annotating && !editing} editor={ed} tiles={tilesRef.current} viewportRef={viewportRef} />
            )}
          </Viewer>
        </section>

        {panel === 'private' && ed.doc && (
          <PrivatePanel rec={rec} editor={ed} onClose={() => setPanel(null)} onDone={(n) => (setPanel(null), flash(t('pv.redacted', { count: n })))} />
        )}
        {edition.panel(ectx)}
        {panel === 'options' && (
          <aside class="panel" aria-label={t('pv.options')}>
            <div class="row">
              <h2 class="grow">{t('pv.options')}</h2>
              <button class="icon-only" onClick={() => setPanel(null)} aria-label={t('pv.options.close')}>
                <IconClose />
              </button>
            </div>
            <div class="seg wide" role="radiogroup" aria-label={t('pv.format')}>
              {FORMATS.map((x) => (
                <button key={x.f} role="radio" aria-checked={format === x.f} aria-pressed={format === x.f} onClick={() => update({ downloadFormat: x.f })}>
                  {x.name}
                </button>
              ))}
            </div>
            <p class="muted small">{FORMATS.find((x) => x.f === format)!.hint()}</p>

            {format === 'pdf' && (
              <div class="fields">
                <span class="label">{t('pv.paper')}</span>
                <select aria-label={t('pv.paper')} value={settings.pdfPageSize} onChange={(e) => update({ pdfPageSize: e.currentTarget.value as Settings['pdfPageSize'] })}>
                  <option value="fit">{t('opt.pdfPaper.fit')}</option>
                  <option value="a4">A4</option>
                  <option value="letter">{t('opt.pdfPaper.letter')}</option>
                  <option value="legal">{t('opt.pdfPaper.legal')}</option>
                  <option value="continuous">{t('opt.pdfPaper.continuous')}</option>
                </select>
                {settings.pdfPageSize !== 'continuous' && <p class="muted small">{t(settings.pdfPageSize === 'fit' ? 'pv.paper.fitNote' : 'pv.paper.paperNote')}</p>}
                {segs.length > 1 && <p class="muted small">{t('pv.adjustPages')}</p>}
                <span class="label">{t('pv.margins')}</span>
                <div class="seg wide" role="radiogroup" aria-label={t('pv.margins')}>
                  {(
                    [
                      ['none', t('opt.pdfMargins.none')],
                      ['small', t('opt.pdfMargins.small')],
                      ['normal', t('opt.pdfMargins.normal')],
                    ] as const
                  ).map(([v, l]) => (
                    <button key={v} role="radio" aria-checked={settings.pdfMargins === v} aria-pressed={settings.pdfMargins === v} onClick={() => update({ pdfMargins: v })}>
                      {l}
                    </button>
                  ))}
                </div>
                <label class="inline">
                  <input type="checkbox" checked={settings.pdfStamp} onChange={(e) => update({ pdfStamp: e.currentTarget.checked })} />
                  {t('opt.pdfStamp')}
                </label>
                {settings.pdfStamp && dateField}
                <label class="inline">
                  <input type="checkbox" checked={settings.pdfSmaller} onChange={(e) => update({ pdfSmaller: e.currentTarget.checked })} />
                  {t('pv.smaller')}
                </label>
              </div>
            )}
            {format !== 'pdf' && (
              <div class="fields">
                <label>
                  {t('opt.imageStamp')}
                  <select value={settings.imageStamp} onChange={(e) => update({ imageStamp: e.currentTarget.value as Settings['imageStamp'] })}>
                    <option value="none">{t('opt.imageStamp.none')}</option>
                    <option value="top">{t('opt.imageStamp.top')}</option>
                    <option value="bottom">{t('opt.imageStamp.bottom')}</option>
                  </select>
                </label>
                {settings.imageStamp !== 'none' && (
                  <>
                    {dateField}
                    <p class="muted small">{t('opt.imageStamp.help')}</p>
                  </>
                )}
              </div>
            )}
            {format !== 'pdf' && segs.length > 1 && (
              <div class="fields">
                <p class="muted small">{t('pv.partsNote', { count: segs.length })}</p>
                <label>
                  {t('opt.multiPart')}
                  <select value={settings.multiPart} onChange={(e) => update({ multiPart: e.currentTarget.value as Settings['multiPart'] })}>
                    <option value="separate">{t('opt.multiPart.separate')}</option>
                    <option value="zip">{t('opt.multiPart.zip')}</option>
                  </select>
                </label>
              </div>
            )}
            {format !== 'pdf' && format !== 'png' && <p class="muted small">{t('pv.lossyNote')}</p>}

            <details>
              <summary>{t('pv.moreOptions')}</summary>
              <div class="fields">
                {format === 'pdf' && (
                  <label>
                    {t('opt.pdfOrientation')}
                    <select value={settings.pdfOrientation} onChange={(e) => update({ pdfOrientation: e.currentTarget.value as Settings['pdfOrientation'] })}>
                      <option value="auto">{t('opt.pdfOrientation.auto')}</option>
                      <option value="portrait">{t('opt.pdfOrientation.portrait')}</option>
                      <option value="landscape">{t('opt.pdfOrientation.landscape')}</option>
                    </select>
                  </label>
                )}
                {(format !== 'pdf' || settings.pdfPageSize === 'continuous') && (
                  <label>
                    {t('opt.maxSegmentHeight')}
                    <input type="number" min={500} max={16000} step={100} value={settings.maxSegmentHeight} onChange={(e) => update({ maxSegmentHeight: Number(e.currentTarget.value) })} />
                  </label>
                )}
                <label>
                  {t('opt.segmentOverlap')}
                  <select value={settings.segmentOverlap} onChange={(e) => update({ segmentOverlap: Number(e.currentTarget.value) as Settings['segmentOverlap'] })}>
                    <option value={0}>{t('opt.segmentOverlap.0')}</option>
                    <option value={40}>40 px</option>
                    <option value={80}>80 px</option>
                  </select>
                </label>
                {format !== 'pdf' && <p class="muted small">{t('pv.dragBreaks')}</p>}
              </div>
            </details>

            <button class="primary big" disabled={!!busy || !plan} onClick={() => doExport()}>
              <IconDownload /> {t('pv.downloadAs', { format: FORMAT_NAME[format] })}
            </button>
            <p class="muted small">
              {partsLabel} · {fmtPx(area.width, area.height)}
              {rec.tileBytes ? ` · ${t('pv.aboutPng', { size: fmtBytes((rec.tileBytes * area.width * area.height) / Math.max(1, rec.width * rec.height)) })}` : ''}
            </p>
          </aside>
        )}
      </div>

      {edition.overlay(ectx)}
      {busy && (
        <div class="busy" role="status">
          {t('pv.busy', { action: busy.label, percent: Math.round(busy.progress * 100) })}
        </div>
      )}
      {toast && (
        <div class={`toast ${toast.kind ?? ''}`} role="status">
          {toast.text}
        </div>
      )}
      {review.open && <ReviewPrompt onClose={review.close} />}
    </div>
  );
}
