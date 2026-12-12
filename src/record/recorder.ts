import { RECORD_QUALITIES, type RecordQuality, type Settings } from '../lib/settings';
import { FREE_RECORD_CAPS, mp4Supported, type RecordCaps } from './caps';
import { transformVideo } from './edition';
import { deleteRecording, putRecording, updateRecording, writeChunk, type RecordingMeta, type RecordingSource } from './store';

/**
 * The recorder. For a tab it runs in the offscreen document and turns a
 * tab-capture stream id into a MediaStream (no screen picker); for a window
 * or the screen it runs in the small recorder window, which already holds
 * the stream from Chrome's picker. It mixes the sound and the microphone,
 * keeps a recorded tab audible, and records in one-second chunks that are
 * saved as they arrive.
 */

export type EndReason = 'stopped' | 'discarded' | 'tab-closed' | 'limit' | 'error';

export interface PrepareRequest {
  id: string;
  /** Tab recording: the id from chrome.tabCapture.getMediaStreamId. */
  streamId?: string;
  /** Window or screen recording: the stream from getDisplayMedia, already chosen by the user. */
  display?: MediaStream;
  title: string;
  url: string;
  settings: Settings;
  /** E2E builds only: record a generated test pattern instead of a tab. */
  test?: boolean;
  /** The tab's size in CSS px and its device pixel ratio, to record at full sharpness. */
  viewport?: { w: number; h: number; dpr: number };
  /** What the licence allows; the free limits when missing. */
  caps?: RecordCaps;
}

/** The largest size for each setting (long side × short side). */
const SIZES: Record<RecordQuality, { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '1440p': { w: 2560, h: 1440 },
  '2160p': { w: 3840, h: 2160 },
};

/** getDisplayMedia video constraints for a window or the screen: as sharp as allowed, never upscaled. */
export function displayVideo(e: Effective): MediaTrackConstraints {
  const cap = SIZES[e.quality];
  // A tall window is limited by its long side too, so allow either orientation.
  const long = Math.max(cap.w, cap.h);
  return { frameRate: { ideal: e.fps, max: e.fps }, width: { max: long }, height: { max: long } };
}

/** The chosen size, lowered to what the licence allows. */
export const allowedQuality = (q: RecordQuality, max: RecordQuality): RecordQuality =>
  RECORD_QUALITIES[Math.min(RECORD_QUALITIES.indexOf(q), RECORD_QUALITIES.indexOf(max))];

export interface Effective {
  quality: RecordQuality;
  fps: 30 | 60;
  mp4: boolean;
}

/** The settings as they apply: Pro-only choices fall back to the free ones without a licence. */
export function effective(s: Settings, caps: RecordCaps): Effective {
  return { quality: allowedQuality(s.recordQuality, caps.maxQuality), fps: caps.fps60 && s.recordFps === 60 ? 60 : 30, mp4: s.recordFile === 'mp4' && mp4Supported() };
}

/**
 * Record at the tab's real pixel size (CSS size × devicePixelRatio, so a
 * Retina tab is captured at 2×), scaled down only to fit the chosen limit.
 * Without this Chrome captures at the CSS size and text looks soft.
 */
export function targetSize(vp: { w: number; h: number; dpr: number }, q: RecordQuality): { w: number; h: number } {
  const w = vp.w * vp.dpr;
  const h = vp.h * vp.dpr;
  const cap = SIZES[q];
  const k = Math.min(1, cap.w / Math.max(w, h), cap.h / Math.min(w, h));
  const even = (n: number) => Math.max(2, 2 * Math.round((n * k) / 2));
  return { w: even(w), h: even(h) };
}

/** Bitrate for screen content: about 0.17 bits per pixel per frame (less per frame at 60 fps), 3–40 Mbit/s. */
export const bitrateFor = (w: number, h: number, fps: 30 | 60 = 30) =>
  Math.round(Math.min(fps === 60 ? 40_000_000 : 20_000_000, Math.max(3_000_000, w * h * fps * (fps === 60 ? 0.11 : 0.17))));

interface Session {
  meta: RecordingMeta;
  recorder: MediaRecorder;
  streams: MediaStream[];
  audio: AudioContext | null;
  seq: number;
  bytes: number;
  writes: Promise<void>;
  elapsedBefore: number;
  runningSince: number | null;
  maxMs: number;
  ticker: ReturnType<typeof setInterval> | null;
  stopping: Promise<{ id: string; saved: boolean }> | null;
  cleanups: (() => void)[];
  stopSelf: (reason: EndReason) => Promise<void>;
}

let active: Session | null = null;

export const isRecording = () => !!active;

const elapsed = (s: Session) => s.elapsedBefore + (s.runningSince === null ? 0 : performance.now() - s.runningSince);

export function pickMime(withAudio: boolean, mp4 = false): string {
  const mp4s = withAudio ? ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4'] : ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1', 'video/mp4'];
  const webms = withAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return [...(mp4 ? mp4s : []), ...webms].find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
}

/** A moving test pattern with a tone, used by the automated tests instead of a real tab. */
/** E2E only: a moving test pattern with a tone, in place of a tab or a window. */
export function testSource(cleanups: (() => void)[]): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const g = canvas.getContext('2d')!;
  let f = 0;
  const timer = setInterval(() => {
    f++;
    g.fillStyle = '#2457d6';
    g.fillRect(0, 0, 640, 360);
    g.fillStyle = '#fff';
    g.fillRect((f * 8) % 640, 150, 60, 60);
    g.font = '28px sans-serif';
    g.fillText(`frame ${f}`, 20, 40);
  }, 33);
  cleanups.push(() => clearInterval(timer));
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const dest = ctx.createMediaStreamDestination();
  osc.connect(dest);
  osc.start();
  cleanups.push(() => void ctx.close());
  return new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
}

async function tabSource(streamId: string, s: Settings, e: Effective, viewport?: PrepareRequest['viewport']): Promise<MediaStream> {
  const cap = SIZES[e.quality];
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const t = viewport && viewport.w > 0 ? targetSize(viewport, e.quality) : null;
  const size = t ? { minWidth: t.w, maxWidth: t.w, minHeight: t.h, maxHeight: t.h } : { maxWidth: cap.w, maxHeight: cap.h };
  // Chrome's tab capture uses these legacy "mandatory" constraints. A stream id can be used once.
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: s.recordTabAudio ? ({ mandatory: source } as MediaTrackConstraints) : false,
      video: { mandatory: { ...source, ...size, maxFrameRate: e.fps } } as MediaTrackConstraints,
    });
  } catch (e) {
    const err = e as DOMException;
    throw new Error(`Chrome couldn't start recording this tab (${err.name}: ${err.message}). Click Record again.`);
  }
}

/** Get the streams and set everything up; recording starts with go(), after the countdown. */
export async function prepare(req: PrepareRequest, onEnd: (id: string, reason: EndReason, saved: boolean, error?: string) => void): Promise<{ width: number; height: number }> {
  if (active) throw new Error('A recording is already running.');
  const s = req.settings;
  const caps = req.caps ?? FREE_RECORD_CAPS;
  const eff = effective(s, caps);
  const cleanups: (() => void)[] = [];
  const streams: MediaStream[] = [];
  try {
    const isDisplay = !!req.display;
    const tab =
      req.display ??
      (req.test && import.meta.env.MODE === 'e2e' ? testSource(cleanups) : await tabSource(req.streamId ?? '', s, eff, req.viewport));
    streams.push(tab);
    const sourceVideo = tab.getVideoTracks()[0];
    if (!sourceVideo) throw new Error('Chrome gave no video to record.');
    // Pages and windows are mostly text: keep detail sharp rather than motion smooth.
    sourceVideo.contentHint = 'detail';
    const surface = (sourceVideo.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface;
    const kind: RecordingSource = !isDisplay ? 'tab' : surface === 'monitor' ? 'screen' : surface === 'browser' ? 'browser' : 'window';
    // Pro: the webcam bubble is drawn onto the video here.
    const transformed = await transformVideo(sourceVideo, s, caps);
    if (transformed) cleanups.push(transformed.cleanup);
    const video = transformed?.track ?? sourceVideo;
    video.contentHint = 'detail';

    let mic: MediaStream | null = null;
    if (s.recordMic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        streams.push(mic);
      } catch {
        throw Object.assign(new Error('Hushshot needs permission to use your microphone. Allow it once, then start again.'), { code: 'mic-permission' });
      }
    }

    // Mix tab sound and mic into one track; keep the tab audible (capturing mutes it otherwise).
    const tabAudio = tab.getAudioTracks();
    let audio: AudioContext | null = null;
    const tracks: MediaStreamTrack[] = [video];
    if (tabAudio.length || mic) {
      audio = new AudioContext();
      const dest = audio.createMediaStreamDestination();
      if (tabAudio.length) {
        const src = audio.createMediaStreamSource(new MediaStream(tabAudio));
        src.connect(dest);
        // A captured tab goes silent for you unless it's played back; a window or the screen doesn't.
        if (!req.test && !isDisplay) src.connect(audio.destination);
      }
      if (mic) audio.createMediaStreamSource(mic).connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }

    const mime = pickMime(tracks.length > 1, eff.mp4);
    // A changed video has the same size as the source, which is what Chrome reports reliably.
    const settings = sourceVideo.getSettings();
    const recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType: mime,
      videoBitsPerSecond: bitrateFor(settings.width ?? 1920, settings.height ?? 1080, eff.fps),
      audioBitsPerSecond: 128_000,
      // Chrome writes MP4 a key frame at a time: one every second keeps "saved every second" true
      // (and crash recovery working). WebM is written as it goes either way.
      ...(mime.startsWith('video/mp4') ? { videoKeyFrameIntervalDuration: 1000 } : {}),
    } as MediaRecorderOptions);
    const meta: RecordingMeta = {
      id: req.id,
      title: req.title || 'Recording',
      url: req.url,
      createdAt: Date.now(),
      status: 'recording',
      durationMs: 0,
      bytes: 0,
      chunks: 0,
      mime: mime.split(';')[0],
      width: settings.width ?? 0,
      height: settings.height ?? 0,
      mic: !!mic,
      tabAudio: tabAudio.length > 0,
      source: kind,
      fps: eff.fps,
    };
    await putRecording(meta);

    const session: Session = {
      meta,
      recorder,
      streams,
      audio,
      seq: 0,
      bytes: 0,
      writes: Promise.resolve(),
      elapsedBefore: 0,
      runningSince: null,
      maxMs: s.recordMaxMinutes * 60_000,
      ticker: null,
      stopping: null,
      cleanups,
      stopSelf: async () => {},
    };
    recorder.ondataavailable = (e) => {
      if (!e.data.size) return;
      const seq = ++session.seq;
      session.bytes += e.data.size;
      const bytes = session.bytes;
      session.writes = session.writes
        .then(() => writeChunk(meta.id, seq, e.data))
        .then(() => updateRecording(meta.id, { bytes, chunks: seq, durationMs: Math.round(elapsed(session)) }))
        .then(() => undefined)
        .catch((err) => console.error('Saving a recording chunk failed', err));
    };
    // The tab was closed, or "Stop sharing" was clicked: keep what was recorded.
    sourceVideo.addEventListener('ended', () => void stopSelf(isDisplay ? 'stopped' : 'tab-closed'));
    active = session;

    async function stopSelf(reason: EndReason) {
      if (active !== session || session.stopping) return;
      try {
        const r = await stop(reason === 'discarded');
        onEnd(r.id, reason, r.saved);
      } catch (err) {
        onEnd(meta.id, 'error', false, String((err as Error)?.message ?? err));
      }
    }
    session.cleanups.push(() => clearInterval(session.ticker ?? undefined));
    session.stopSelf = stopSelf;
    return { width: meta.width, height: meta.height };
  } catch (e) {
    for (const st of streams) st.getTracks().forEach((t) => t.stop());
    cleanups.forEach((c) => c());
    throw e;
  }
}

/** Start recording (after the countdown). onTick runs every second with the recorded time. */
export function go(onTick: (id: string, elapsedMs: number, paused: boolean) => void): void {
  const s = active;
  if (!s) throw new Error('Nothing to record.');
  s.recorder.start(1000);
  s.runningSince = performance.now();
  s.ticker = setInterval(() => {
    const ms = elapsed(s);
    onTick(s.meta.id, ms, s.runningSince === null);
    if (ms >= s.maxMs) void s.stopSelf('limit');
  }, 1000);
}

export function pause(): number {
  const s = active;
  if (!s || s.runningSince === null) return s ? elapsed(s) : 0;
  s.recorder.pause();
  s.elapsedBefore += performance.now() - s.runningSince;
  s.runningSince = null;
  return s.elapsedBefore;
}

export function resume(): number {
  const s = active;
  if (!s || s.runningSince !== null) return s ? elapsed(s) : 0;
  s.recorder.resume();
  s.runningSince = performance.now();
  return s.elapsedBefore;
}

/** Stop and save (or delete, when discarding). Waits until every chunk is on disk. */
export function stop(discard = false): Promise<{ id: string; saved: boolean }> {
  const s = active;
  if (!s) return Promise.reject(new Error('Nothing is being recorded.'));
  s.stopping ??= (async () => {
    const durationMs = Math.round(elapsed(s));
    s.runningSince = null;
    if (s.recorder.state !== 'inactive') {
      const stopped = new Promise<void>((r) => s.recorder.addEventListener('stop', () => r(), { once: true }));
      s.recorder.stop();
      await stopped;
    }
    await s.writes;
    for (const st of s.streams) st.getTracks().forEach((t) => t.stop());
    s.cleanups.forEach((c) => c());
    await s.audio?.close().catch(() => {});
    active = null;
    if (discard || s.seq === 0) {
      await deleteRecording(s.meta.id);
      return { id: s.meta.id, saved: false };
    }
    await updateRecording(s.meta.id, { status: 'done', durationMs, bytes: s.bytes, chunks: s.seq });
    return { id: s.meta.id, saved: true };
  })();
  return s.stopping;
}
