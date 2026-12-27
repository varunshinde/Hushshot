import { useEffect, useRef, useState } from 'preact/hooks';
import { buildFilename } from '../../lib/export/filename';
import { saveUrl } from '../../lib/export/save';
import { loadSettings, saveSettings } from '../../lib/settings';
import { deleteRecording, getRecording, mp4Copy, readVideo, type RecordingMeta } from '../../record/store';
import { PrivacyNote, usePrivacyNote } from '../shared/PrivacyNote';
import { ReviewPrompt, useReview } from '../shared/ReviewPrompt';
import { fmtBytes, fmtDate, fmtDuration } from '../shared/format';
import { IconDelete, IconDownload, IconMic, IconRecord } from '../shared/icons';
import { RecordingTools } from './edition';
import { t } from '../../i18n/t';

const params = new URLSearchParams(location.search);


/** One-time microphone or camera permission. The hidden recorder page can't ask, so this page does. */
function GrantDevice({ kind }: { kind: 'mic' | 'camera' }) {
  const [state, setState] = useState<'ask' | 'ok' | 'denied'>('ask');
  const allow = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia(kind === 'mic' ? { audio: true } : { video: true });
      s.getTracks().forEach((t) => t.stop());
      await saveSettings(kind === 'mic' ? { recordMic: true } : { recordWebcam: true });
      setState('ok');
      setTimeout(() => chrome.tabs.getCurrent().then((t) => (t?.id ? chrome.tabs.remove(t.id) : undefined)), 2500);
    } catch {
      setState('denied');
    }
  };
  return (
    <main class="grant">
      <img src="/icons/icon-128.png" width="64" height="64" alt="" />
      <h1>{t(`grant.${kind}.title`)}</h1>
      <p class="muted">{t(`grant.${kind}.intro`)}</p>
      {state === 'ask' && (
        <button class="primary big" onClick={allow}>
          {kind === 'mic' ? <IconMic /> : <IconRecord />} {t(`grant.${kind}.button`)}
        </button>
      )}
      {state === 'ok' && (
        <p class="notice ok" role="status">
          {t(`grant.${kind}.ok`)}
        </p>
      )}
      {state === 'denied' && (
        <p class="notice err" role="alert">
          {t(`grant.${kind}.denied`)}
        </p>
      )}
    </main>
  );
}

function Player({ id }: { id: string }) {
  const [meta, setMeta] = useState<RecordingMeta | null | undefined>(undefined);
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  // The video's own size: a window or screen can change size after the recording was set up.
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // Converting a WebM recording to MP4: progress 0–1, or null when idle.
  const [converting, setConverting] = useState<number | null>(null);
  const privacy = usePrivacyNote();
  const review = useReview(() => converting !== null || privacy.show !== false || meta?.status === 'recovered');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let u: string | null = null;
    (async () => {
      const m = (await getRecording(id)) ?? null;
      setMeta(m);
      if (!m) return;
      document.title = `${m.title} · ${t('title.recording')}`;
      const b = await readVideo(m);
      setBlob(b);
      u = URL.createObjectURL(b);
      setUrl(u);
    })().catch((e) => setMsg({ text: t('rec.openFailed', { error: (e as Error).message }), err: true }));
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);

  if (meta === undefined) return <main class="pad muted">{t('common.loading')}</main>;
  if (meta === null)
    return (
      <main class="pad">
        <p class="notice err">{t('rec.gone')}</p>
      </main>
    );

  const isMp4 = meta.mime === 'video/mp4';
  const fromTab = !meta.source || meta.source === 'tab' || meta.source === 'browser';
  const sound = t(`rec.sound.${meta.tabAudio ? (fromTab ? 'tab' : 'system') : 'none'}${meta.mic ? 'Mic' : ''}` as 'rec.sound.none');

  /** The message to show once it's saved, or null when the user cancelled. */
  const save = async (href: string, ext: 'mp4' | 'webm', release?: () => void): Promise<string | null> => {
    const s = await loadSettings();
    const name = buildFilename(s.filenameTemplate, { title: meta.title, date: new Date(meta.createdAt), ext });
    if (!(await saveUrl(href, name, { folder: s.downloadFolder, ask: s.saveAs }, release))) return null;
    return s.saveAs ? t('common.saved') : t(release ? 'rec.savedMp4' : 'rec.saved');
  };
  const download = async () => {
    if (!url) return;
    try {
      const text = await save(url, isMp4 ? 'mp4' : 'webm');
      if (!text) return;
      setMsg({ text });
      review.saved();
    } catch (e) {
      setMsg({ text: t('pv.failed', { action: t('pv.download'), error: (e as Error).message }), err: true });
      review.failed();
    }
  };
  /** A WebM recording as MP4: converted on this computer the first time, then kept. */
  const downloadMp4 = async () => {
    if (converting !== null) return;
    const abort = new AbortController();
    abortRef.current = abort;
    setMsg(null);
    setConverting(0);
    try {
      const file = await mp4Copy(meta, (f) => setConverting(f), abort.signal);
      const href = URL.createObjectURL(file);
      const text = await save(href, 'mp4', () => URL.revokeObjectURL(href));
      if (!text) return;
      setMsg({ text });
      review.saved();
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') setMsg({ text: t('rec.convertCancelled') });
      else {
        setMsg({ text: t('rec.convertFailed', { error: (e as Error).message }), err: true });
        review.failed();
      }
    } finally {
      setConverting(null);
      abortRef.current = null;
    }
  };
  const remove = async () => {
    if (!confirm(t('rec.deleteConfirm'))) return;
    try {
      await deleteRecording(meta.id);
      setMeta(null);
    } catch (e) {
      setMsg({ text: t('lib.deleteFailed', { error: (e as Error).message }), err: true });
    }
  };

  return (
    <main class="rec">
      <header class="rec-top">
        <img src="/icons/icon-32.png" width="22" height="22" alt="" />
        <div class="grow">
          <h1 dir="auto">{meta.title}</h1>
          <p class="meta">
            <span><bdi>{fmtDate(meta.createdAt)}</bdi></span>
            <span><bdi>{fmtDuration(meta.durationMs)}</bdi></span>
            <span>{t(`rec.source.${meta.source === 'browser' ? 'tab' : meta.source ?? 'tab'}`)}</span>
            {(size || meta.width > 0) && <span><bdi>{`${size?.w ?? meta.width} × ${size?.h ?? meta.height}${meta.fps === 60 ? ' · 60 fps' : ''}`}</bdi></span>}
            <span><bdi>{fmtBytes(blob?.size ?? meta.bytes)}</bdi></span>
            <span>{sound}</span>
          </p>
        </div>
        {isMp4 ? (
          <button class="primary" disabled={!url} onClick={download}>
            <IconDownload /> {t('rec.downloadMp4')}
          </button>
        ) : (
          <>
            <button class="primary" disabled={!url || converting !== null} onClick={downloadMp4} title={t('rec.mp4.title')}>
              <IconDownload /> {converting === null ? t('rec.downloadMp4') : t('rec.converting', { percent: Math.round(converting * 100) })}
            </button>
            {converting !== null ? (
              <button onClick={() => abortRef.current?.abort()}>{t('common.cancel')}</button>
            ) : (
              <button disabled={!url} onClick={download} title={t('rec.webm.title')}>
                WebM
              </button>
            )}
          </>
        )}
        <RecordingTools meta={meta} blob={blob} flash={(text, err) => setMsg({ text, err })} />
        <button class="danger" onClick={remove} title={t('rec.delete.title')}>
          <IconDelete /> {t('rec.delete')}
        </button>
      </header>
      {privacy.show && <PrivacyNote onDone={privacy.dismiss} />}
      {meta.status === 'recovered' && (
        <p class="notice warn">{t('rec.recovered')}</p>
      )}
      {msg && (
        <p class={`notice ${msg.err ? 'err' : 'ok'}`} role="status">
          {msg.text}
        </p>
      )}
      <div class="stage">{url ? <video
              src={url}
              controls
              autoPlay={false}
              preload="metadata"
              aria-label={t('common.recording')}
              onLoadedMetadata={(e) => e.currentTarget.videoWidth > 0 && setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
            /> : <p class="muted">{t('rec.preparing')}</p>}</div>
      {review.open && <ReviewPrompt onClose={review.close} />}
    </main>
  );
}


export function App() {
  const grant = params.get('grant');
  if (grant === 'mic' || grant === 'camera') return <GrantDevice kind={grant} />;
  const id = params.get('id');
  return id ? <Player id={id} /> : <main class="pad">{t('rec.none')}</main>;
}
