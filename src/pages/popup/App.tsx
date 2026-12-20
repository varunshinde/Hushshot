import { useEffect, useState } from 'preact/hooks';
import { predictSize } from '../../lib/capture/plan';
import { restrictionReason } from '../../lib/capture/restricted';
import { sendToBackground } from '../../lib/messages';
import { loadSettings, saveSettings, type Settings } from '../../lib/settings';
import { getBlob, listCaptures } from '../../lib/storage/db';
import type { CaptureMode, CaptureSummary } from '../../lib/types';
import { listRecordings, type RecordingMeta } from '../../record/store';
import { PrivacyNote, usePrivacyNote } from '../shared/PrivacyNote';
import { fmtBytes, fmtDate, fmtDuration, fmtPx } from '../shared/format';
import { IconArea, IconDelete, IconElement, IconGear, IconLock, IconMic, IconPause, IconPlay, IconRecord, IconScreen, IconStop, IconVisible } from '../shared/icons';
import { tj } from '../../i18n/jsx';
import { t } from '../../i18n/t';
import { qualityLabel, qualityName } from '../shared/labels';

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

const SMALL_MODES: { mode: CaptureMode; label: () => string; Icon: typeof IconVisible }[] = [
  { mode: 'visible', label: () => t('popup.mode.visible'), Icon: IconVisible },
  { mode: 'region', label: () => t('popup.mode.region'), Icon: IconArea },
  { mode: 'element', label: () => t('popup.mode.element'), Icon: IconElement },
];

/** A heading with a link to the full list. */
const ListHeading = ({ title, show }: { title: string; show: 'captures' | 'recordings' }) => (
  <div class="row list-heading">
    <h2 class="grow">{title}</h2>
    <a href={chrome.runtime.getURL(`/library.html#${show}`)} target="_blank" rel="noreferrer" aria-label={`${title}: ${t('popup.seeAll')}`}>
      {t('popup.seeAll')}
    </a>
  </div>
);

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [tipsSeen, setTipsSeen] = useState(true);
  const privacy = usePrivacyNote();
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
      const [active] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
      setTab(active ?? null);
      if (!active?.id) setError(t('popup.noTab'));
      const blocked = restrictionReason(active?.url, await chrome.extension.isAllowedFileSchemeAccess());
      if (blocked) setError(blocked);
      else if (active?.id) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: active.id }, files: ['/capture.js'] });
          const [r] = await chrome.scripting.executeScript({
            target: { tabId: active.id },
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

  if (!settings) return <div class="pad muted">{t('common.loading')}</div>;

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
      setStartError(t('popup.captureFailed', { error: (e as Error).message }));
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
      setStartError(t('popup.recordFailed', { error: (e as Error).message }));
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
      setStartError(t('popup.recordFailed', { error: (e as Error).message }));
    }
  };

  const recControl = async (action: 'pause' | 'resume' | 'stop' | 'discard') => {
    if (action === 'discard' && !confirm(t('popup.discardConfirm'))) return;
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
  const quality = usesSharp ? qualityName(settings.quality) : t('popup.screenQuality');

  return (
    <main>
      <header class="row">
        <img src="/icons/icon-32.png" width="22" height="22" alt="" />
        <strong class="grow">Hushshot</strong>
        <span class="offline" title={t('popup.offline.title')}>
          <IconLock size={12} /> {t('popup.offline')}
        </span>
        <button class="icon-btn" onClick={() => chrome.runtime.openOptionsPage()} title={t('popup.settings')} aria-label={t('popup.settings')}>
          <IconGear />
        </button>
      </header>

      {privacy.show && <PrivacyNote onDone={privacy.dismiss} />}
      {/* One thing at a time: the tips follow once the privacy note is read. */}
      {!tipsSeen && privacy.show === false && (
        <section class="tips" aria-label={t('popup.tips')}>
          <p>{tj('popup.tips.welcome', { welcome: <b>{t('popup.tips.welcomeWord')}</b> })}</p>
          <ul>
            <li>{fullKey ? tj('popup.tips.shortcut', { key: <kbd dir="ltr">{fullKey}</kbd> }) : t('popup.tips.shortcutUnset')}</li>
            <li>{tj('popup.tips.esc', { key: <kbd>{t('key.esc')}</kbd> })}</li>
            <li>{settings.downloadFolder ? tj('popup.tips.folder', { folder: <span dir="ltr">{settings.downloadFolder}</span> }) : t('popup.tips.folderNone')}</li>
            {usesSharp && <li>{t('popup.tips.debugBar')}</li>}
          </ul>
          <button onClick={dismissTips}>{t('popup.tips.ok')}</button>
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
        <section class={`rec-live ${rec.phase}`} aria-label={t('popup.rec.label')}>
          <span class="dot" aria-hidden="true" />
          <b class="grow" role="timer">
            {t(rec.phase === 'paused' ? 'popup.rec.paused' : rec.phase === 'recording' ? 'popup.rec.recording' : 'popup.rec.starting', { time: fmtDuration(rec.elapsedMs) })}
          </b>
          {rec.phase === 'paused' ? (
            <button disabled={recBusy} onClick={() => recControl('resume')} title={t('popup.rec.resume')}>
              <IconPlay /> {t('popup.rec.resume')}
            </button>
          ) : (
            <button disabled={recBusy || rec.phase !== 'recording'} onClick={() => recControl('pause')} title={t('popup.rec.pause')}>
              <IconPause /> {t('popup.rec.pause')}
            </button>
          )}
          <button class="stop" disabled={recBusy} onClick={() => recControl('stop')} title={t('popup.rec.stop.title')}>
            <IconStop /> {t('popup.rec.stop')}
          </button>
          <button class="icon-btn" disabled={recBusy} onClick={() => recControl('discard')} title={t('popup.rec.discard')} aria-label={t('popup.rec.discard.label')}>
            <IconDelete />
          </button>
        </section>
      )}

      <button class="capture-main" disabled={disabled} onClick={() => capture('full')} aria-keyshortcuts={fullKey || undefined}>
        <span class="label">{t('popup.full')}</span>
        {fullKey && <kbd dir="ltr">{fullKey}</kbd>}
        <span class="sub">
          {starting
            ? t('popup.starting')
            : est
              ? t(measure!.height > settings.maxHeightCss ? 'popup.estimate.capped' : 'popup.estimate', { quality, size: fmtBytes(est.pngMB * 1048576), px: fmtPx(est.width, est.height) })
              : t('popup.full.sub')}
        </span>
      </button>

      <section class="modes" aria-label={t('popup.modes')}>
        {SMALL_MODES.map(({ mode, label, Icon }) => {
          const key = shortcuts[COMMAND_FOR[mode]];
          return (
            <button key={mode} disabled={disabled} onClick={() => capture(mode)} title={key ? `${label()} (${key})` : label()}>
              <Icon size={18} />
              <span>{label()}</span>
              {key && <small dir="ltr">{key}</small>}
            </button>
          );
        })}
      </section>

      <div class="row quality">
        <span class="muted grow">{t('popup.quality')}</span>
        {usesSharp ? (
          <select value={settings.quality} onChange={(e) => update({ quality: Number(e.currentTarget.value) as Settings['quality'] })} aria-label={t('popup.quality')}>
            {([1, 2, 3, 4] as const).map((q) => (
              <option key={q} value={q}>
                {qualityLabel(q)}
              </option>
            ))}
          </select>
        ) : (
          <button class="link" onClick={() => update({ engine: 'auto' })} title={t('popup.sharpOff.title')}>
            {t('popup.sharpOff', { scale: measure?.dpr ?? 1 })}
          </button>
        )}
      </div>
      {!rec && (
        <section class="record" aria-label={t('popup.record')}>
          <button class="rec-btn" disabled={disabled || recBusy} onClick={startRecording} title={shortcuts['record-tab'] ? `${t('popup.recordTab')} (${shortcuts['record-tab']})` : t('popup.recordTab')}>
            <IconRecord /> {t('popup.recordTab')}
          </button>
          <button class="rec-btn alt" disabled={recBusy} onClick={startScreenRecording} title={t('popup.recordScreen.title')}>
            <IconScreen /> {t('popup.recordScreen')}
          </button>
          <label class="switch" title={t('popup.mic.title')}>
            <input type="checkbox" checked={settings.recordMic} onChange={(e) => toggleMic(e.currentTarget.checked)} />
            <IconMic size={14} /> {t('popup.mic')}
          </label>
          <label class="switch" title={t('popup.tabSound.title')}>
            <input type="checkbox" checked={settings.recordTabAudio} onChange={(e) => update({ recordTabAudio: e.currentTarget.checked })} /> {t('popup.tabSound')}
          </label>
        </section>
      )}
      {measure && measure.root !== 'page' && <p class="muted small">{t('popup.panel', { panel: measure.root })}</p>}

      {recent.length > 0 && (
        <section aria-label={t('popup.recent.label')}>
          <ListHeading title={t('popup.recent')} show="captures" />
          <ul class="recent">
            {recent.map((c) => (
              <li key={c.id}>
                <a href={chrome.runtime.getURL(`/preview.html?id=${c.id}`)} target="_blank" rel="noreferrer" title={`${c.title || t('common.untitled')}\n${fmtDate(c.createdAt)} · ${fmtPx(c.width, c.height)}`}>
                  {c.thumb ? <img src={c.thumb} alt="" /> : <span class="ph" />}
                  <span class="t" dir="auto">{c.title || t('common.untitled')}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recordings.length > 0 && (
        <section aria-label={t('popup.recordings.label')}>
          <ListHeading title={t('popup.recordings')} show="recordings" />
          <ul class="recordings">
            {recordings.map((r) => (
              <li key={r.id}>
                <a href={chrome.runtime.getURL(`/recording.html?id=${r.id}`)} target="_blank" rel="noreferrer">
                  <IconPlay size={12} />
                  <span class="t grow" dir="auto">{r.title || t('common.recording')}</span>
                  <span class="muted">{r.status === 'recording' ? t('popup.recordings.live') : fmtDuration(r.durationMs)}</span>
                  {r.status === 'recovered' && <span class="tag">{t('popup.recordings.recovered')}</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer class="row">
        <button class="link" disabled={disabled} onClick={() => capture('full', true)} title={t('popup.pickScroll.title')}>
          {t('popup.pickScroll')}
        </button>
        <span class="grow" />
        <span class="muted">{t('popup.escCancels')}</span>
      </footer>
    </main>
  );
}
