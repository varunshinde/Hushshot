import { useCallback, useEffect, useState } from 'preact/hooks';
import { t } from '../../i18n/t';
import { onEvent, sendToBackground } from '../../lib/messages';
import { captureTimes, deleteCapture, getBlob, getCapture, summary } from '../../lib/storage/db';
import type { CaptureSummary } from '../../lib/types';
import { deleteRecording, listRecordings, type RecordingMeta } from '../../record/store';
import { fmtBytes, fmtDate, fmtDuration, fmtPx } from '../shared/format';
import { IconDelete, IconPlay } from '../shared/icons';

/** Every capture and recording stored in the browser, with a way to delete each one or all of them. */

type Item = { kind: 'capture'; id: string; createdAt: number } | { kind: 'recording'; id: string; createdAt: number; meta: RecordingMeta };
const FILTERS = ['all', 'captures', 'recordings'] as const;
type Filter = (typeof FILTERS)[number];

/** Cards drawn at a time: each one reads its capture and preview picture. */
const PAGE = 48;

const inFilter = (f: Filter) => (i: Item) => f === 'all' || (f === 'captures') === (i.kind === 'capture');
const running = (i: Item) => i.kind === 'recording' && i.meta.status === 'recording';
const filterName = (f: Filter) => t(f === 'all' ? 'lib.all' : f === 'captures' ? 'lib.captures' : 'popup.recordings');
const remove = (i: Item) => (i.kind === 'capture' ? deleteCapture(i.id) : deleteRecording(i.id));

async function loadItems(): Promise<Item[]> {
  // Recordings cut off by a crash are marked as recovered first, so they can be opened and deleted.
  await sendToBackground({ target: 'background', type: 'rec-state' }).catch(() => {});
  const [captures, recordings] = await Promise.all([captureTimes(), listRecordings(Infinity)]);
  return [
    ...captures.map((c): Item => ({ kind: 'capture', ...c })),
    ...recordings.map((meta): Item => ({ kind: 'recording', id: meta.id, createdAt: meta.createdAt, meta })),
  ].sort((a, b) => b.createdAt - a.createdAt);
}

function CaptureCard({ id, onDelete }: { id: string; onDelete: () => void }) {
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
      <a href={chrome.runtime.getURL(`/preview.html?id=${id}`)} target="_blank" rel="noreferrer" title={c ? `${title}\n${c.url}` : undefined}>
        {thumb ? <img src={thumb} alt="" /> : <span class="ph" />}
        <b dir="auto">{c ? title : '…'}</b>
        {c && (
          <span class="muted">
            <bdi>{fmtDate(c.createdAt)}</bdi>
            <br />
            <bdi>{fmtPx(c.width, c.height)}</bdi> · <bdi>{fmtBytes(c.bytes)}</bdi>
          </span>
        )}
      </a>
      <button class="icon-btn" onClick={onDelete} title={t('pv.delete')} aria-label={`${t('pv.delete')}: ${title}`}>
        <IconDelete />
      </button>
    </li>
  );
}

function RecordingCard({ meta, onDelete }: { meta: RecordingMeta; onDelete: () => void }) {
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

  const load = useCallback(async () => {
    const list = await loadItems();
    setItems(list);
    return list;
  }, []);

  useEffect(() => {
    const reload = () => void load().catch((e) => setError(String((e as Error)?.message ?? e)));
    reload();
    // Something was captured, recorded or deleted in another tab.
    const onVisible = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    const off = onEvent((e) => e.type === 'capture-updated' && reload());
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
    history.replaceState(null, '', `#${f}`);
  };

  const deleteItems = async (list: Item[]) => {
    setBusy(true);
    setError(null);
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

  if (!items) return <main class="muted">{error ?? t('common.loading')}</main>;
  const visible = items.filter(inFilter(filter));

  return (
    <main>
      <header class="row">
        <img src="/icons/icon-32.png" width="26" height="26" alt="" />
        <h1>{t('lib.title')}</h1>
      </header>
      <p class="muted intro">{t('lib.intro')}</p>
      <div class="row bar">
        <div class="seg" role="group" aria-label={t('lib.show')}>
          {FILTERS.map((f) => (
            <button key={f} aria-pressed={f === filter} onClick={() => choose(f)}>
              {filterName(f)} <small>{items.filter(inFilter(f)).length}</small>
            </button>
          ))}
        </div>
        <span class="grow" />
        <button class="danger" disabled={busy || !visible.some((i) => !running(i))} onClick={() => void deleteAll()}>
          <IconDelete /> {t(filter === 'all' ? 'lib.deleteAll' : filter === 'captures' ? 'lib.deleteAllCaptures' : 'lib.deleteAllRecordings')}
        </button>
      </div>
      {error && (
        <p class="notice err" role="alert">
          {error}
        </p>
      )}
      {visible.length === 0 ? (
        <p class="empty muted">{t('lib.empty')}</p>
      ) : (
        <ul class="cards" aria-busy={busy}>
          {visible.slice(0, shown).map((i) =>
            i.kind === 'capture' ? <CaptureCard key={i.id} id={i.id} onDelete={() => deleteOne(i)} /> : <RecordingCard key={i.id} meta={i.meta} onDelete={() => deleteOne(i)} />,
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
