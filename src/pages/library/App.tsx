import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n/t';
import { exportFiles } from '../../lib/export/exporter';
import { buildFilename } from '../../lib/export/filename';
import { saveFile } from '../../lib/export/save';
import { TileSource } from '../../lib/image/render';
import { onEvent, sendToBackground } from '../../lib/messages';
import { loadSettings, type Settings } from '../../lib/settings';
import { captureTimes, deleteCapture, getBlob, getCapture, summary } from '../../lib/storage/db';
import { matchItem, passSearch, searchable, searchableWords, searchTerms, type Searchable, type Snippet } from '../../lib/text/search';
import type { CaptureSummary } from '../../lib/types';
import { deleteRecording, listRecordings, readVideo, type RecordingMeta } from '../../record/store';
import { fmtBytes, fmtDate, fmtDay, fmtDuration, fmtPx } from '../shared/format';
import { IconDelete, IconDownload, IconPlay } from '../shared/icons';

/** Every capture and recording stored in the browser: search them, see what they take up, and delete one, some or all. */

type Item = { kind: 'capture'; id: string; createdAt: number } | { kind: 'recording'; id: string; createdAt: number; meta: RecordingMeta };
const FILTERS = ['all', 'captures', 'recordings'] as const;
type Filter = (typeof FILTERS)[number];
type Sort = 'newest' | 'largest';

const DAY = 86_400_000;
const AGES = [30, 90, 365];

/** Cards drawn at a time: each one reads its capture and preview picture. */
const PAGE = 48;

const inFilter = (f: Filter) => (i: Item) => f === 'all' || (f === 'captures') === (i.kind === 'capture');
const running = (i: Item) => i.kind === 'recording' && i.meta.status === 'recording';
const filterName = (f: Filter) => t(f === 'all' ? 'lib.all' : f === 'captures' ? 'lib.captures' : 'popup.recordings');
const keyOf = (i: Item) => `${i.kind}/${i.id}`;
const remove = (i: Item) => (i.kind === 'capture' ? deleteCapture(i.id) : deleteRecording(i.id));

/** Saves one item the way its own page would: a capture in the chosen format, a recording as it was recorded. False when cancelled. */
async function saveItem(i: Item, s: Settings): Promise<boolean> {
  const to = { folder: s.downloadFolder };
  if (i.kind === 'recording') {
    const ext = i.meta.mime === 'video/mp4' ? 'mp4' : 'webm';
    const name = buildFilename(s.filenameTemplate, { title: i.meta.title, date: new Date(i.createdAt), ext });
    return saveFile({ name, blob: await readVideo(i.meta) }, to);
  }
  const rec = await getCapture(i.id);
  if (!rec) throw new Error(t('pv.err.gone'));
  const tiles = new TileSource(rec);
  try {
    for (const f of await exportFiles(rec, tiles, s, s.downloadFormat)) if (!(await saveFile(f, to))) return false;
    return true;
  } finally {
    tiles.close();
  }
}

async function loadItems(): Promise<Item[]> {
  // Recordings cut off by a crash are marked as recovered first, so they can be opened and deleted.
  await sendToBackground({ target: 'background', type: 'rec-state' }).catch(() => {});
  const [captures, recordings] = await Promise.all([captureTimes(), listRecordings(Infinity)]);
  return [
    ...captures.map((c): Item => ({ kind: 'capture', ...c })),
    ...recordings.map((meta): Item => ({ kind: 'recording', id: meta.id, createdAt: meta.createdAt, meta })),
  ].sort((a, b) => b.createdAt - a.createdAt);
}

/** What an item takes up and what can be found in it. Read from storage, kept only while this page is open. */
interface Detail {
  bytes: number;
  search: Searchable;
}

async function readDetail(i: Item): Promise<Detail | null> {
  if (i.kind === 'recording') return { bytes: i.meta.bytes, search: searchable(i.meta.title || t('common.recording'), i.meta.url) };
  const rec = await getCapture(i.id);
  return rec ? { bytes: rec.tileBytes, search: searchable(rec.title || t('common.untitled'), rec.url, searchableWords(rec)) } : null;
}

/** Details of every item, read in the background after the list is on screen. `version` changes when they must be read again. */
function useDetails(items: Item[] | null, version: number) {
  const [details, setDetails] = useState<Map<string, Detail>>(new Map());
  const [progress, setProgress] = useState(0);
  const everRead = useRef(false);
  const read = useRef({ version, map: new Map<string, Detail>() });
  useEffect(() => {
    if (!items) return;
    if (read.current.version !== version) read.current = { version, map: new Map() };
    let gone = false;
    (async () => {
      const old = read.current.map;
      const first = !everRead.current;
      const map = new Map<string, Detail>();
      let shown = performance.now();
      for (const [n, i] of items.entries()) {
        const d = (i.kind === 'capture' && old.get(keyOf(i))) || (await readDetail(i).catch(() => null));
        if (gone) return;
        if (d) (map.set(keyOf(i), d), old.set(keyOf(i), d));
        // The first time, show what's been read so far. Later, keep what's on screen until everything is read.
        if (first && performance.now() - shown > 200) {
          shown = performance.now();
          setDetails(new Map(map));
          setProgress(n / items.length);
        }
      }
      read.current.map = map;
      everRead.current = true;
      setDetails(map);
      setProgress(1);
    })();
    return () => {
      gone = true;
    };
  }, [items, version]);
  return { details, progress };
}

const Found = ({ s }: { s?: Snippet }) =>
  s ? (
    <span class="found" dir="auto">
      {s.before}
      <mark>{s.hit}</mark>
      {s.after}
    </span>
  ) : null;

function OlderMenu({ disabled, onPick }: { disabled: boolean; onPick: (days: number) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  // Before the menu is drawn, so an Escape right after opening it isn't missed.
  useLayoutEffect(() => {
    if (!open) return;
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span class="older" ref={ref}>
      <button class="danger" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('lib.older')}
      </button>
      {open && (
        <span class="menu" role="menu">
          {AGES.map((d) => (
            <button key={d} role="menuitem" onClick={() => (setOpen(false), onPick(d))}>
              {d === 365 ? t('lib.older.year') : t('lib.older.days', { count: d })}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

interface Pick {
  on: boolean;
  set: (on: boolean) => void;
}

const Tick = ({ pick, title }: { pick: Pick; title: string }) => (
  <label class="tick" title={t('lib.select')}>
    <input type="checkbox" checked={pick.on} onChange={(e) => pick.set(e.currentTarget.checked)} aria-label={`${t('lib.select')}: ${title}`} />
  </label>
);

function CaptureCard({ id, found, pick, onOpen, onDelete }: { id: string; found?: Snippet; pick: Pick; onOpen: () => void; onDelete: () => void }) {
  const [c, setC] = useState<CaptureSummary | null>(null);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    (async () => {
      const rec = await getCapture(id);
      if (!rec || gone) return;
      setC(summary(rec));
      const b = rec.thumbKey ? await getBlob(rec.thumbKey) : undefined;
      if (!b || gone) return;
      setThumb((url = URL.createObjectURL(b)));
    })().catch(() => {});
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  const title = c?.title || t('common.untitled');
  return (
    <li>
      <a href={chrome.runtime.getURL(`/preview.html?id=${id}`)} target="_blank" rel="noreferrer" onClick={onOpen} onAuxClick={onOpen} title={c ? `${title}\n${c.url}` : undefined}>
        {thumb ? <img src={thumb} alt="" /> : <span class="ph" />}
        <b dir="auto">{c ? title : '…'}</b>
        {c && (
          <span class="muted">
            <bdi>{fmtDate(c.createdAt)}</bdi>
            <br />
            <bdi>{fmtPx(c.width, c.height)}</bdi> · <bdi>{fmtBytes(c.bytes)}</bdi>
          </span>
        )}
        <Found s={found} />
      </a>
      <Tick pick={pick} title={title} />
      <button class="icon-btn" onClick={onDelete} title={t('pv.delete')} aria-label={`${t('pv.delete')}: ${title}`}>
        <IconDelete />
      </button>
    </li>
  );
}

function RecordingCard({ meta, pick, onDelete }: { meta: RecordingMeta; pick: Pick; onDelete: () => void }) {
  const live = meta.status === 'recording';
  const title = meta.title || t('common.recording');
  return (
    <li>
      <a href={chrome.runtime.getURL(`/recording.html?id=${meta.id}`)} target="_blank" rel="noreferrer" title={meta.url ? `${title}\n${meta.url}` : title}>
        <span class="ph video">
          <IconPlay size={28} />
          <span>{live ? t('popup.recordings.live') : fmtDuration(meta.durationMs)}</span>
        </span>
        <b dir="auto">{title}</b>
        <span class="muted">
          <bdi>{fmtDate(meta.createdAt)}</bdi>
          <br />
          <bdi>{fmtBytes(meta.bytes)}</bdi>
          {meta.status === 'recovered' && ` · ${t('popup.recordings.recovered')}`}
        </span>
      </a>
      {!live && <Tick pick={pick} title={title} />}
      {!live && (
        <button class="icon-btn" onClick={onDelete} title={t('rec.delete.title')} aria-label={`${t('rec.delete.title')}: ${title}`}>
          <IconDelete />
        </button>
      )}
    </li>
  );
}

export function App() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [filter, setFilter] = useState<Filter>(() => FILTERS.find((f) => f === location.hash.slice(1)) ?? 'all');
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<{ n: number; total: number } | null>(null);
  /** Changes when a capture may have been edited, so its words are read again. */
  const [version, setVersion] = useState(0);
  const { details, progress } = useDetails(items, version);

  const load = useCallback(async () => {
    const list = await loadItems();
    setItems(list);
    return list;
  }, []);

  useEffect(() => {
    const reload = () => void load().catch((e) => setError(String((e as Error)?.message ?? e)));
    reload();
    // Something was captured, recorded or deleted in another tab.
    const onVisible = () => document.visibilityState === 'visible' && (setVersion((v) => v + 1), reload());
    document.addEventListener('visibilitychange', onVisible);
    const off = onEvent((e) => e.type === 'capture-updated' && (setVersion((v) => v + 1), reload()));
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      // Not on every tick of the timer, only when a recording starts or ends.
      const r = changes.recording;
      if (area === 'session' && r && (r.oldValue as { id?: string } | undefined)?.id !== (r.newValue as { id?: string } | undefined)?.id) reload();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      off();
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [load]);

  const choose = (f: Filter) => {
    setFilter(f);
    setShown(PAGE);
    setTicked(new Set());
    history.replaceState(null, '', `#${f}`);
  };

  const deleteItems = async (list: Item[]) => {
    setBusy(true);
    setError(null);
    setNote(null);
    let failed: string | null = null;
    for (const i of list) {
      try {
        await remove(i);
      } catch (e) {
        failed = (e as Error).message;
      }
    }
    // Pieces that belonged to nothing in the list go too.
    await sendToBackground({ target: 'background', type: 'clean-up' }).catch(() => {});
    await load().catch(() => {});
    if (failed) setError(t('lib.deleteFailed', { error: failed }));
    setBusy(false);
  };
  const deleteOne = (i: Item) => {
    if (confirm(t(i.kind === 'capture' ? 'pv.deleteConfirm' : 'rec.deleteConfirm'))) void deleteItems([i]);
  };
  const deleteAll = async () => {
    // What's there now, so the number asked about is the number deleted. A running recording is left alone.
    const list = (await load()).filter(inFilter(filter)).filter((i) => !running(i));
    if (list.length && confirm(t('lib.deleteAllConfirm', { count: list.length }))) await deleteItems(list);
  };

  const deleteOlder = async (days: number) => {
    const before = Date.now() - days * DAY;
    const list = (await load()).filter(inFilter(filter)).filter((i) => !running(i) && i.createdAt < before);
    const date = fmtDay(before);
    if (!list.length) return setNote(t('lib.olderNone', { date }));
    if (confirm(t('lib.olderConfirm', { count: list.length, date }))) await deleteItems(list);
  };

  const saveItems = async (list: Item[]) => {
    setBusy(true);
    setError(null);
    setNote(null);
    const s = await loadSettings();
    let saved = 0;
    let failed = 0;
    let why = '';
    for (const [n, i] of list.entries()) {
      setSaving({ n: n + 1, total: list.length });
      try {
        if (await saveItem(i, s)) saved++;
      } catch (e) {
        failed++;
        why = (e as Error).message;
      }
    }
    if (saved) setNote(t('lib.downloaded', { count: saved }));
    if (failed) setError(t('lib.downloadFailed', { count: failed, error: why }));
    setTicked(new Set());
    setSaving(null);
    setBusy(false);
  };

  const terms = useMemo(() => searchTerms(query), [query]);
  const searching = terms.length > 0;
  const visible = useMemo(() => {
    let list = (items ?? []).filter(inFilter(filter)).map((item) => ({ item, found: undefined as Snippet | undefined }));
    if (searching)
      list = list.flatMap(({ item }) => {
        const d = details.get(keyOf(item));
        const m = d && matchItem(d.search, terms);
        return m?.found ? [{ item, found: m.snippet }] : [];
      });
    const size = (i: Item) => details.get(keyOf(i))?.bytes ?? 0;
    return sort === 'largest' ? list.sort((a, b) => size(b.item) - size(a.item)) : list;
  }, [items, filter, terms, details, sort]);

  if (!items) return <main class="muted">{error ?? t('common.loading')}</main>;
  const used = [...details.values()].reduce((n, d) => n + d.bytes, 0);
  const drawn = visible.slice(0, shown);
  // Only what's ticked and on screen: nothing out of sight is ever downloaded or deleted.
  const picked = drawn.map((v) => v.item).filter((i) => ticked.has(keyOf(i)) && !running(i));
  const pickOf = (i: Item): Pick => ({
    on: ticked.has(keyOf(i)),
    set: (on) => {
      const next = new Set(ticked);
      if (on) next.add(keyOf(i));
      else next.delete(keyOf(i));
      setTicked(next);
    },
  });
  const deletePicked = async () => {
    if (!confirm(t('lib.deletePicked', { count: picked.length }))) return;
    await deleteItems(picked);
    setTicked(new Set());
  };
  const deletable = items.some((i) => inFilter(filter)(i) && !running(i));

  return (
    <main>
      <header class="row">
        <img src="/icons/icon-32.png" width="26" height="26" alt="" />
        <h1 class="grow">{t('lib.title')}</h1>
        {progress === 1 && used > 0 && <span class="muted used">{t('lib.used', { size: fmtBytes(used) })}</span>}
      </header>
      <p class="muted intro">{t('lib.intro')}</p>
      <input
        type="search"
        class="search"
        placeholder={t('lib.search')}
        aria-label={t('lib.search')}
        value={query}
        maxLength={200}
        spellcheck={false}
        autocomplete="off"
        dir="auto"
        onInput={(e) => (setQuery(e.currentTarget.value), setShown(PAGE), setNote(null), setTicked(new Set()))}
      />
      <div class="row bar">
        <div class="seg" role="group" aria-label={t('lib.show')}>
          {FILTERS.map((f) => (
            <button key={f} aria-pressed={f === filter} onClick={() => choose(f)}>
              {filterName(f)} <small>{items.filter(inFilter(f)).length}</small>
            </button>
          ))}
        </div>
        <select aria-label={t('lib.sort')} value={sort} onChange={(e) => (setSort(e.currentTarget.value as Sort), setShown(PAGE))}>
          <option value="newest">{t('lib.sort.newest')}</option>
          <option value="largest">{t('lib.sort.largest')}</option>
        </select>
        <span class="grow" />
        {searching ? (
          <span class="muted" role="status">
            {progress < 1 ? t('lib.reading', { percent: Math.round(progress * 100) }) : t('lib.results', { count: visible.length })}
          </span>
        ) : (
          // Not while searching: "all" would mean more than the results on screen.
          <>
            <OlderMenu disabled={busy || !deletable} onPick={(d) => void deleteOlder(d)} />
            <button class="danger" disabled={busy || !deletable} onClick={() => void deleteAll()}>
              <IconDelete /> {t(filter === 'all' ? 'lib.deleteAll' : filter === 'captures' ? 'lib.deleteAllCaptures' : 'lib.deleteAllRecordings')}
            </button>
          </>
        )}
      </div>
      {picked.length > 0 && (
        <div class="row picked" role="group" aria-label={t('lib.selected', { count: picked.length })}>
          <b role="status">{saving ? t('lib.downloading', { n: saving.n, total: saving.total }) : t('lib.selected', { count: picked.length })}</b>
          <button class="link" disabled={busy} onClick={() => setTicked(new Set(drawn.map((v) => v.item).filter((i) => !running(i)).map(keyOf)))}>
            {t('lib.selectAll')}
          </button>
          <button class="link" disabled={busy} onClick={() => setTicked(new Set())}>
            {t('lib.selectNone')}
          </button>
          <span class="grow" />
          <button class="get" disabled={busy} onClick={() => void saveItems(picked)}>
            <IconDownload /> {t('pv.download')}
          </button>
          <button class="danger" disabled={busy} onClick={() => void deletePicked()}>
            <IconDelete /> {t('ann.delete')}
          </button>
        </div>
      )}
      {note && (
        <p class="notice info" role="status">
          {note}
        </p>
      )}
      {error && (
        <p class="notice err" role="alert">
          {error}
        </p>
      )}
      {visible.length === 0 ? (
        <p class="empty muted">
          {!searching ? t('lib.empty') : progress === 1 && (
            <>
              {t('lib.noResults', { query: query.trim() })}
              <br />
              <small>{t('lib.noResults.hint')}</small>
            </>
          )}
        </p>
      ) : (
        <ul class={`cards${picked.length ? ' picking' : ''}`} aria-busy={busy}>
          {drawn.map(({ item: i, found }) =>
            i.kind === 'capture' ? <CaptureCard key={i.id} id={i.id} found={found} pick={pickOf(i)} onOpen={() => found && passSearch(i.id, query)} onDelete={() => deleteOne(i)} /> : <RecordingCard key={i.id} meta={i.meta} pick={pickOf(i)} onDelete={() => deleteOne(i)} />,
          )}
        </ul>
      )}
      {visible.length > shown && (
        <button class="more" onClick={() => setShown(shown + PAGE)}>
          {t('lib.more')}
        </button>
      )}
    </main>
  );
}
