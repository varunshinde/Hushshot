import { useEffect, useRef, useState } from 'preact/hooks';
import { buildFilename, withFolder } from '../../lib/export/filename';
import { loadSettings, saveSettings } from '../../lib/settings';
import { deleteRecording, getRecording, mp4Copy, readVideo, type RecordingMeta } from '../../record/store';
import { fmtBytes, fmtDate, fmtDuration } from '../shared/format';
import { IconDelete, IconDownload, IconMic, IconRecord } from '../shared/icons';
import { RecordingTools } from './edition';

const params = new URLSearchParams(location.search);

const DEVICE = {
  mic: { title: 'Use your microphone in recordings', what: 'Your voice is recorded', button: 'Allow microphone', name: 'Microphone' },
  camera: { title: 'Show your camera in recordings', what: 'Your camera is recorded', button: 'Allow camera', name: 'Camera' },
};

/** One-time microphone or camera permission. The hidden recorder page can't ask, so this page does. */
function GrantDevice({ kind }: { kind: 'mic' | 'camera' }) {
  const [state, setState] = useState<'ask' | 'ok' | 'denied'>('ask');
  const d = DEVICE[kind];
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
      <h1>{d.title}</h1>
      <p class="muted">Chrome asks once. {d.what} only while you record, and stays on this computer like everything else in Hushshot.</p>
      {state === 'ask' && (
        <button class="primary big" onClick={allow}>
          {kind === 'mic' ? <IconMic /> : <IconRecord />} {d.button}
        </button>
      )}
      {state === 'ok' && (
        <p class="notice ok" role="status">
          {d.name} allowed. Click Record in the Hushshot menu again. This tab closes by itself.
        </p>
      )}
      {state === 'denied' && (
        <p class="notice err" role="alert">
          Chrome blocked the {kind === 'mic' ? 'microphone' : 'camera'}. Click the icon at the right of the address bar to allow it, then try again.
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
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let u: string | null = null;
    (async () => {
      const m = (await getRecording(id)) ?? null;
      setMeta(m);
      if (!m) return;
      document.title = `${m.title} · Hushshot recording`;
      const b = await readVideo(m);
      setBlob(b);
      u = URL.createObjectURL(b);
      setUrl(u);
    })().catch((e) => setMsg({ text: `Couldn't open the recording: ${(e as Error).message}`, err: true }));
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);

  if (meta === undefined) return <main class="pad muted">Loading…</main>;
  if (meta === null)
    return (
      <main class="pad">
        <p class="notice err">This recording doesn't exist any more. It may have been deleted.</p>
      </main>
    );

  const isMp4 = meta.mime === 'video/mp4';
  const fromTab = !meta.source || meta.source === 'tab' || meta.source === 'browser';
  const sound = [meta.tabAudio && (fromTab ? 'Tab sound' : 'Sound'), meta.mic && 'microphone'].filter(Boolean).join(' + ');

  const save = async (href: string, ext: 'mp4' | 'webm') => {
    const s = await loadSettings();
    const name = buildFilename(s.filenameTemplate, { title: meta.title, date: new Date(meta.createdAt), ext });
    await chrome.downloads.download({ url: href, filename: withFolder(s.downloadFolder, name), conflictAction: 'uniquify', saveAs: false });
  };
  const download = async () => {
    if (!url) return;
    await save(url, isMp4 ? 'mp4' : 'webm');
    setMsg({ text: 'Saved to your Downloads folder.' });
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
      await save(href, 'mp4');
      // The download has its own copy once it starts.
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      setMsg({ text: 'Saved to your Downloads folder as MP4.' });
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') setMsg({ text: 'Conversion cancelled.' });
      else setMsg({ text: `Couldn't make an MP4: ${(e as Error).message}`, err: true });
    } finally {
      setConverting(null);
      abortRef.current = null;
    }
  };
  const remove = async () => {
    if (!confirm('Delete this recording? This can’t be undone.')) return;
    await deleteRecording(meta.id);
    setMeta(null);
  };

  return (
    <main class="rec">
      <header class="rec-top">
        <img src="/icons/icon-32.png" width="22" height="22" alt="" />
        <div class="grow">
          <h1>{meta.title}</h1>
          <p class="meta">
            <span>{fmtDate(meta.createdAt)}</span>
            <span>{fmtDuration(meta.durationMs)}</span>
            <span>{SOURCE_LABEL[meta.source ?? 'tab']}</span>
            {(size || meta.width > 0) && <span>{`${size?.w ?? meta.width} × ${size?.h ?? meta.height}${meta.fps === 60 ? ' · 60 fps' : ''}`}</span>}
            <span>{fmtBytes(blob?.size ?? meta.bytes)}</span>
            <span>{sound ? sound.charAt(0).toUpperCase() + sound.slice(1) : 'No sound'}</span>
          </p>
        </div>
        {isMp4 ? (
          <button class="primary" disabled={!url} onClick={download}>
            <IconDownload /> Download MP4
          </button>
        ) : (
          <>
            <button class="primary" disabled={!url || converting !== null} onClick={downloadMp4} title="Plays in QuickTime, Windows, VLC, phones and video editors">
              <IconDownload /> {converting === null ? 'Download MP4' : `Making MP4… ${Math.round(converting * 100)}%`}
            </button>
            {converting !== null ? (
              <button onClick={() => abortRef.current?.abort()}>Cancel</button>
            ) : (
              <button disabled={!url} onClick={download} title="Chrome's own format; plays in Chrome and some players">
                WebM
              </button>
            )}
          </>
        )}
        <RecordingTools meta={meta} blob={blob} flash={(text, err) => setMsg({ text, err })} />
        <button class="danger" onClick={remove} title="Delete this recording">
          <IconDelete /> Delete
        </button>
      </header>
      {meta.status === 'recovered' && (
        <p class="notice warn">This recording was cut off (Chrome closed or crashed). Everything saved up to that moment is here.</p>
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
              aria-label="Recording"
              onLoadedMetadata={(e) => e.currentTarget.videoWidth > 0 && setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
            /> : <p class="muted">Preparing the video…</p>}</div>
    </main>
  );
}

const SOURCE_LABEL: Record<NonNullable<RecordingMeta['source']>, string> = { tab: 'Tab', browser: 'Tab', window: 'Window', screen: 'Screen' };

export function App() {
  const grant = params.get('grant');
  if (grant === 'mic' || grant === 'camera') return <GrantDevice kind={grant} />;
  const id = params.get('id');
  return id ? <Player id={id} /> : <main class="pad">No recording selected.</main>;
}
