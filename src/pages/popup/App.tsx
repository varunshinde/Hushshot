import { useEffect, useState } from 'preact/hooks';
import { predictSize } from '../../lib/capture/plan';
import { restrictionReason } from '../../lib/capture/restricted';
import { sendToBackground } from '../../lib/messages';
import { loadSettings, QUALITY_LABELS, saveSettings, type Settings } from '../../lib/settings';
import { getBlob, listCaptures } from '../../lib/storage/db';
import type { CaptureMode, CaptureSummary } from '../../lib/types';
import { listRecordings, type RecordingMeta } from '../../record/store';
import { fmtBytes, fmtDate, fmtDuration, fmtPx } from '../shared/format';
import { IconArea, IconDelete, IconElement, IconGear, IconLock, IconMic, IconPause, IconPlay, IconRecord, IconScreen, IconStop, IconVisible } from '../shared/icons';

interface RecState {
  id: string;
  tabId: number;
  phase: 'starting' | 'countdown' | 'recording' | 'paused';
  elapsedMs: number;
}

interface Measure {
  width: number;
  height: number;
  dpr: number;
  root: string;
}

const TIPS_KEY = 'tipsSeen';

const COMMAND_FOR: Record<CaptureMode, string> = {
  visible: 'capture-visible',
  full: 'capture-full',
  region: 'capture-region',
  element: 'capture-element',
};

const SMALL_MODES: { mode: CaptureMode; label: string; Icon: typeof IconVisible }[] = [
  { mode: 'visible', label: 'Visible', Icon: IconVisible },
  { mode: 'region', label: 'Area', Icon: IconArea },
  { mode: 'element', label: 'Element', Icon: IconElement },
];

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [tipsSeen, setTipsSeen] = useState(true);
  const [shortcuts, setShortcuts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [recent, setRecent] = useState<(CaptureSummary & { thumb?: string })[]>([]);
  const [rec, setRec] = useState<RecState | null>(null);
  const [recordings, setRecordings] = useState<RecordingMeta[]>([]);
  const [micPerm, setMicPerm] = useState<PermissionState>('prompt');
  const [recBusy, setRecBusy] = useState(false);

  // Recording state: read once, then follow the background's updates (every second while recording).
  useEffect(() => {
    sendToBackground<{ state: RecState | null }>({ target: 'background', type: 'rec-state' })
      .then((r) => setRec(r.state))
      .catch(() => {});
    listRecordings(2).then(setRecordings).catch(() => {});
    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((p) => setMicPerm(p.state))
      .catch(() => {});
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && 'recording' in changes) setRec((changes.recording.newValue as RecState | undefined) ?? null);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  useEffect(() => {
    (async () => {
      setSettings(await loadSettings());
      setTipsSeen(!!(await chrome.storage.local.get(TIPS_KEY))[TIPS_KEY]);
      chrome.commands.getAll().then((cmds) => setShortcuts(Object.fromEntries(cmds.map((c) => [c.name ?? '', c.shortcut ?? '']))));
      // E2E builds only: ?tab=<id> targets a tab, so the popup can be opened as a page in tests.
      const forced = import.meta.env.MODE === 'e2e' ? Number(new URLSearchParams(location.search).get('tab')) : 0;
      const [t] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
      setTab(t ?? null);
      if (!t?.id) setError('No active tab to capture.');
      const blocked = restrictionReason(t?.url, await chrome.extension.isAllowedFileSchemeAccess());
      if (blocked) setError(blocked);
      else if (t?.id) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['/capture.js'] });
          const [r] = await chrome.scripting.executeScript({
            target: { tabId: t.id },
            func: () => (globalThis as unknown as { __localCapture: { measure(): Measure } }).__localCapture.measure(),
          });
          setMeasure(r.result as Measure);
        } catch {
          /* page not scriptable yet; capture will report */
        }
      }
      const list = await listCaptures(3);
      setRecent(
        await Promise.all(
          list.map(async (c) => {
            const b = c.thumbKey ? await getBlob(c.thumbKey) : undefined;
            return { ...c, thumb: b ? URL.createObjectURL(b) : undefined };
          }),
        ),
      );
    })();
  }, []);

  if (!settings) return <div class="pad muted">Loading…</div>;

  const update = async (patch: Partial<Settings>) => setSettings(await saveSettings(patch));
  const usesSharp = settings.engine !== 'scroll';
  const scale = usesSharp ? settings.quality : measure?.dpr ?? 1;
  const est = measure ? predictSize(measure.width, Math.min(measure.height, settings.maxHeightCss), scale) : null;
  const disabled = !!error || !tab || starting;

  const capture = async (mode: CaptureMode, pickContainer = false) => {
    if (disabled || !tab?.id) return;
    setStarting(true);
    setStartError(null);
    try {
      // Wait until the background accepts the request: a message sent from a popup that
      // closes straight away is dropped while Chrome wakes a sleeping service worker.
      await sendToBackground({ target: 'background', type: 'capture', mode, tabId: tab.id, pickContainer });
      window.close();
    } catch (e) {
      setStarting(false);
      setStartError(`Couldn't start the capture: ${(e as Error).message}`);
    }
  };

  const grantMic = async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('/recording.html?grant=mic') });
    window.close();
  };

  const startRecording = async () => {
    if (disabled || !tab?.id) return;
    if (settings.recordMic && micPerm !== 'granted') return grantMic();
    setRecBusy(true);
    setStartError(null);
    try {
      await sendToBackground({ target: 'background', type: 'rec-start', tabId: tab.id });
      window.close();
    } catch (e) {
      setRecBusy(false);
      if ((e as { code?: string }).code === 'mic-permission') return grantMic();
      if ((e as { code?: string }).code === 'camera-permission') {
        await chrome.tabs.create({ url: chrome.runtime.getURL('/recording.html?grant=camera') });
        return window.close();
      }
      setStartError(`Couldn't start recording: ${(e as Error).message}`);
    }
  };

  const startScreenRecording = async () => {
    setRecBusy(true);
    setStartError(null);
    try {
      await sendToBackground({ target: 'background', type: 'rec-start-screen' });
      window.close();
    } catch (e) {
      setRecBusy(false);
      setStartError(`Couldn't start recording: ${(e as Error).message}`);
    }
  };

  const recControl = async (action: 'pause' | 'resume' | 'stop' | 'discard') => {
    if (action === 'discard' && !confirm('Discard this recording? It will be deleted.')) return;
    setRecBusy(true);
    try {
      await sendToBackground({ target: 'background', type: 'rec-control', action });
      if (action === 'stop' || action === 'discard') window.close();
    } catch (e) {
      setStartError((e as Error).message);
    } finally {
      setRecBusy(false);
    }
  };

  const toggleMic = (on: boolean) => {
    update({ recordMic: on });
    if (on && micPerm !== 'granted') void grantMic();
  };

  const dismissTips = () => {
    chrome.storage.local.set({ [TIPS_KEY]: true });
    setTipsSeen(true);
  };

  const fullKey = shortcuts[COMMAND_FOR.full];
  const qualityName = usesSharp ? QUALITY_LABELS[settings.quality].replace(/ \(.*/, '') : 'Screen quality';

  return (
    <main>
      <header class="row">
        <img src="/icons/icon-32.png" width="22" height="22" alt="" />
        <strong class="grow">Hushshot</strong>
        <span class="offline" title="Nothing leaves your computer: no account, no uploads, no network requests.">
          <IconLock size={12} /> Offline
        </span>
        <button class="icon-btn" onClick={() => chrome.runtime.openOptionsPage()} title="Settings" aria-label="Settings">
          <IconGear />
        </button>
      </header>

      {!tipsSeen && (
        <section class="tips" aria-label="Tips">
          <p>
            <b>Welcome.</b> A few things that help:
          </p>
          <ul>
            <li>{fullKey ? <kbd>{fullKey}</kbd> : 'A keyboard shortcut'} captures the full page from any tab.</li>
            <li>
              Press <kbd>Esc</kbd> to cancel a capture.
            </li>
            <li>Files are saved to Downloads{settings.downloadFolder ? `/${settings.downloadFolder}` : ''}.</li>
            {usesSharp && <li>While capturing, Chrome shows a bar saying this extension is debugging the tab. That's how Sharp mode draws the page at 2×–4×; it closes when the capture ends.</li>}
          </ul>
          <button onClick={dismissTips}>Got it</button>
        </section>
      )}

      {error && (
        <p class="notice err" role="alert">
          {error}
        </p>
      )}
      {startError && (
        <p class="notice err" role="alert">
          {startError}
        </p>
      )}

      {rec && (
        <section class={`rec-live ${rec.phase}`} aria-label="Recording">
          <span class="dot" aria-hidden="true" />
          <b class="grow" role="timer">
            {rec.phase === 'paused' ? 'Paused' : rec.phase === 'recording' ? 'Recording' : 'Starting'} {fmtDuration(rec.elapsedMs)}
          </b>
          {rec.phase === 'paused' ? (
            <button disabled={recBusy} onClick={() => recControl('resume')} title="Resume">
              <IconPlay /> Resume
            </button>
          ) : (
            <button disabled={recBusy || rec.phase !== 'recording'} onClick={() => recControl('pause')} title="Pause">
              <IconPause /> Pause
            </button>
          )}
          <button class="stop" disabled={recBusy} onClick={() => recControl('stop')} title="Stop and save">
            <IconStop /> Stop
          </button>
          <button class="icon-btn" disabled={recBusy} onClick={() => recControl('discard')} title="Discard" aria-label="Discard recording">
            <IconDelete />
          </button>
        </section>
      )}

      <button class="capture-main" disabled={disabled} onClick={() => capture('full')} aria-keyshortcuts={fullKey || undefined}>
        <span class="label">Capture full page</span>
        {fullKey && <kbd>{fullKey}</kbd>}
        <span class="sub">
          {starting
            ? 'Starting…'
            : est
              ? `${qualityName} · about ${fmtBytes(est.pngMB * 1048576)} · ${fmtPx(est.width, est.height)}${measure!.height > settings.maxHeightCss ? ' (capped)' : ''}`
              : 'The whole page, top to bottom'}
        </span>
      </button>

      <section class="modes" aria-label="Other capture modes">
        {SMALL_MODES.map(({ mode, label, Icon }) => {
          const key = shortcuts[COMMAND_FOR[mode]];
          return (
            <button key={mode} disabled={disabled} onClick={() => capture(mode)} title={key ? `${label} (${key})` : label}>
              <Icon size={18} />
              <span>{label}</span>
              {key && <small>{key}</small>}
            </button>
          );
        })}
      </section>

      <div class="row quality">
        <span class="muted grow">Quality</span>
        {usesSharp ? (
          <select value={settings.quality} onChange={(e) => update({ quality: Number(e.currentTarget.value) as Settings['quality'] })} aria-label="Quality">
            {([1, 2, 3, 4] as const).map((q) => (
              <option key={q} value={q}>
                {QUALITY_LABELS[q]}
              </option>
            ))}
          </select>
        ) : (
          <button class="link" onClick={() => update({ engine: 'auto' })} title="Sharp mode is off in Settings">
            Screen ({measure?.dpr ?? 1}×) · Turn on Sharp mode
          </button>
        )}
      </div>
      {!rec && (
        <section class="record" aria-label="Record">
          <button class="rec-btn" disabled={disabled || recBusy} onClick={startRecording} title={shortcuts['record-tab'] ? `Record this tab (${shortcuts['record-tab']})` : 'Record this tab'}>
            <IconRecord /> Record this tab
          </button>
          <button class="rec-btn alt" disabled={recBusy} onClick={startScreenRecording} title="Record another window or your whole screen">
            <IconScreen /> Window or screen
          </button>
          <label class="switch" title="Record your voice too">
            <input type="checkbox" checked={settings.recordMic} onChange={(e) => toggleMic(e.currentTarget.checked)} />
            <IconMic size={14} /> Mic
          </label>
          <label class="switch" title="Record the tab's own sound">
            <input type="checkbox" checked={settings.recordTabAudio} onChange={(e) => update({ recordTabAudio: e.currentTarget.checked })} /> Tab sound
          </label>
        </section>
      )}
      {measure && measure.root !== 'page' && <p class="muted small">This page scrolls inside a panel ({measure.root}). It's captured automatically.</p>}

      {recent.length > 0 && (
        <section aria-label="Recent captures">
          <h2>Recent</h2>
          <ul class="recent">
            {recent.map((c) => (
              <li key={c.id}>
                <a href={chrome.runtime.getURL(`/preview.html?id=${c.id}`)} target="_blank" rel="noreferrer" title={`${c.title || 'Untitled'}\n${fmtDate(c.createdAt)} · ${fmtPx(c.width, c.height)}`}>
                  {c.thumb ? <img src={c.thumb} alt="" /> : <span class="ph" />}
                  <span class="t">{c.title || 'Untitled'}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recordings.length > 0 && (
        <section aria-label="Recent recordings">
          <h2>Recordings</h2>
          <ul class="recordings">
            {recordings.map((r) => (
              <li key={r.id}>
                <a href={chrome.runtime.getURL(`/recording.html?id=${r.id}`)} target="_blank" rel="noreferrer">
                  <IconPlay size={12} />
                  <span class="t grow">{r.title || 'Recording'}</span>
                  <span class="muted">{r.status === 'recording' ? 'recording…' : fmtDuration(r.durationMs)}</span>
                  {r.status === 'recovered' && <span class="tag">recovered</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer class="row">
        <button class="link" disabled={disabled} onClick={() => capture('full', true)} title="For app pages where the wrong part scrolls">
          Pick scroll area…
        </button>
        <span class="grow" />
        <span class="muted">Esc cancels a capture</span>
      </footer>
    </main>
  );
}
