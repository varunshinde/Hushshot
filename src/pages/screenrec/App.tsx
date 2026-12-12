import { useEffect, useRef, useState } from 'preact/hooks';
import { sendToBackground, type RecAction } from '../../lib/messages';
import { loadSettings, saveSettings, type Settings } from '../../lib/settings';
import { newId } from '../../lib/storage/db';
import { recordCaps } from '../../record/edition';
import { displayVideo, effective, go, pause, prepare, resume, stop, testSource, type EndReason } from '../../record/recorder';
import { fmtDuration } from '../shared/format';

/**
 * The recorder window, for recording another window or the whole screen.
 * Chrome's picker can only be opened from a page the user clicked in, so
 * this small window asks first; once a window or screen is chosen, the
 * recording runs here (the background starts, pauses and stops it, the same
 * way it does the offscreen document for a tab).
 */

type Phase = 'idle' | 'picking' | 'countdown' | 'recording' | 'paused' | 'saving';

const TEST = import.meta.env.MODE === 'e2e' && new URLSearchParams(location.search).has('test');

/** Chrome's share dialog is drawn inside this window: in a small one it hides the list, so nothing can be picked. */
const PICKER_SIZE = { width: 760, height: 720 };
/** The recorder's own size while recording. */
const COMPACT_SIZE = { width: 380, height: 300 };

/** Resize this recorder window around its centre, kept on the screen. Only the popup window; never a normal browser window. */
async function resizeSelf(size: { width: number; height: number }) {
  if (TEST) return;
  try {
    const win = await chrome.windows.getCurrent();
    if (win.type !== 'popup' || win.id === undefined) return;
    const s = screen as Screen & { availLeft?: number; availTop?: number };
    const width = Math.min(size.width, s.availWidth);
    const height = Math.min(size.height, s.availHeight);
    if (win.width === width && win.height === height) return;
    const minLeft = s.availLeft ?? 0;
    const minTop = s.availTop ?? 0;
    const cx = (win.left ?? minLeft) + (win.width ?? width) / 2;
    const cy = (win.top ?? minTop) + (win.height ?? height) / 2;
    const left = Math.round(Math.min(Math.max(cx - width / 2, minLeft), minLeft + s.availWidth - width));
    const top = Math.round(Math.min(Math.max(cy - height / 2, minTop), minTop + s.availHeight - height));
    await chrome.windows.update(win.id, { width, height, left, top });
  } catch {
    // Resizing is a convenience; the recording works without it.
  }
}

const IS_MAC = /Mac/i.test(navigator.platform);

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const [what, setWhat] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const idRef = useRef<string | null>(null);

  useEffect(() => {
    void loadSettings().then(setSettings);
  }, []);

  // Requests from the background: start after the countdown, pause, resume, stop.
  useEffect(() => {
    const onMessage = (msg: { target?: string; type?: string; id?: string; action?: RecAction }, sender: chrome.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
      if (msg?.target !== 'screenrec') return false;
      if (sender.id !== chrome.runtime.id || sender.tab || !idRef.current || msg.id !== idRef.current) {
        sendResponse({ ok: false, error: 'Not allowed' });
        return false;
      }
      const run = async (): Promise<unknown> => {
        if (msg.type === 'rec-go') {
          go((id, ms, paused) => {
            setElapsed(ms);
            void sendToBackground({ target: 'background', type: 'rec-tick', id, elapsedMs: ms, paused }).catch(() => {});
          });
          setPhase('recording');
          return undefined;
        }
        if (msg.action === 'pause') {
          setPhase('paused');
          return pause();
        }
        if (msg.action === 'resume') {
          setPhase('recording');
          return resume();
        }
        setPhase('saving');
        return stop(msg.action === 'discard');
      };
      run().then(
        (value) => sendResponse({ ok: true, value }),
        (e) => sendResponse({ ok: false, error: String((e as Error)?.message ?? e) }),
      );
      return true;
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, []);

  // The local countdown mirrors the one on the toolbar icon.
  useEffect(() => {
    if (phase !== 'countdown' || count <= 0) return;
    const t = setTimeout(() => setCount((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, count]);

  const update = async (patch: Partial<Settings>) => setSettings(await saveSettings(patch));

  const choose = async () => {
    if (!settings) return;
    setError('');
    setPhase('picking');
    const caps = await recordCaps();
    const eff = effective(settings, caps);
    const cleanups: (() => void)[] = [];
    let display: MediaStream;
    // Room for the share dialog's list of windows and screens.
    await resizeSelf(PICKER_SIZE);
    try {
      display = TEST
        ? testSource(cleanups)
        : await navigator.mediaDevices.getDisplayMedia({
            // Open the dialog on Window rather than Chrome Tab (a tab has its own Record button).
            video: { ...displayVideo(eff), displaySurface: 'window' },
            audio: settings.recordTabAudio,
            // Not this window itself; whole-screen and window choices both offered.
            selfBrowserSurface: 'exclude',
            systemAudio: 'include',
            monitorTypeSurfaces: 'include',
          } as DisplayMediaStreamOptions);
    } catch (e) {
      setPhase('idle');
      void resizeSelf(COMPACT_SIZE);
      // Closing the picker is not an error.
      if ((e as DOMException).name !== 'NotAllowedError') setError(`Chrome couldn't start the recording (${(e as Error).message}).`);
      return;
    }
    void resizeSelf(COMPACT_SIZE);
    const surface = (display.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface;
    const label = surface === 'monitor' ? 'Screen recording' : surface === 'browser' ? 'Tab recording' : 'Window recording';
    setWhat(surface === 'monitor' ? 'your screen' : surface === 'browser' ? 'a tab' : 'a window');
    const id = newId();
    const release = () => {
      display.getTracks().forEach((t) => t.stop());
      cleanups.forEach((c) => c());
    };
    try {
      await sendToBackground({ target: 'background', type: 'rec-window-starting', id });
    } catch (e) {
      release();
      setPhase('idle');
      setError((e as Error).message);
      return;
    }
    idRef.current = id;
    try {
      await prepare({ id, display, title: label, url: '', settings, caps }, (endId: string, reason: EndReason, saved: boolean, err?: string) => {
        release();
        setPhase('saving');
        void sendToBackground({ target: 'background', type: 'rec-ended', id: endId, reason, saved, error: err }).catch(() => {});
      });
    } catch (e) {
      release();
      idRef.current = null;
      setPhase('idle');
      setError((e as Error).message);
      void sendToBackground({ target: 'background', type: 'rec-window-failed', id }).catch(() => {});
      return;
    }
    const countdown = settings.recordCountdown && !TEST;
    setCount(countdown ? 3 : 0);
    setPhase(countdown ? 'countdown' : 'recording');
    await sendToBackground({ target: 'background', type: 'rec-window-ready', id, countdown });
  };

  const control = async (action: RecAction) => {
    if (action === 'discard' && !confirmDiscard) {
      setConfirmDiscard(true);
      setTimeout(() => setConfirmDiscard(false), 3000);
      return;
    }
    try {
      await sendToBackground({ target: 'background', type: 'rec-control', action });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!settings) return null;

  if (phase === 'idle' || phase === 'picking') {
    return (
      <main class="sr">
        <h1>Record a window or your screen</h1>
        <p class="muted">Chrome will ask which window or screen to share. The video stays on this computer.</p>
        {IS_MAC && (
          <p class="muted hint">
            No windows to pick? Allow Chrome in System Settings → Privacy &amp; Security → Screen &amp; System Audio Recording, then reopen Chrome.
          </p>
        )}
        <div class="opts">
          <label class="inline">
            <input type="checkbox" checked={settings.recordTabAudio} onChange={(e) => update({ recordTabAudio: e.currentTarget.checked })} /> Sound
          </label>
          <label class="inline">
            <input type="checkbox" checked={settings.recordMic} onChange={(e) => update({ recordMic: e.currentTarget.checked })} /> Microphone
          </label>
        </div>
        <button class="primary big" disabled={phase === 'picking'} onClick={choose}>
          <span class="dot" aria-hidden="true" /> Choose what to record
        </button>
        {error && (
          <p class="notice err" role="alert">
            {error}
          </p>
        )}
      </main>
    );
  }

  return (
    <main class={`sr live ${phase}`}>
      <div class="status" role="status">
        <span class="dot" aria-hidden="true" />
        {phase === 'countdown' ? (
          <span class="big-time">Starting in {Math.max(count, 1)}…</span>
        ) : phase === 'saving' ? (
          <span class="big-time">Saving…</span>
        ) : (
          <span class="big-time" role="timer">
            {fmtDuration(elapsed)}
          </span>
        )}
        {phase === 'paused' && <span class="muted">Paused</span>}
      </div>
      <div class="controls">
        {phase === 'paused' ? (
          <button onClick={() => control('resume')}>Resume</button>
        ) : (
          <button disabled={phase !== 'recording'} onClick={() => control('pause')}>
            Pause
          </button>
        )}
        <button class="stop" disabled={phase === 'saving' || phase === 'countdown'} onClick={() => control('stop')}>
          Stop
        </button>
        <button class={confirmDiscard ? 'danger confirm' : 'danger'} disabled={phase === 'saving'} onClick={() => control('discard')}>
          {confirmDiscard ? 'Discard?' : 'Discard'}
        </button>
      </div>
      <p class="muted hint">
        Recording {what}.{' '}
        {what === 'your screen' ? 'This window shows in the video; minimize it if you like, the recording keeps going.' : 'This window is not in the video.'} You can also stop
        from the Hushshot icon or Chrome's “Stop sharing” bar.
      </p>
      {error && (
        <p class="notice err" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
