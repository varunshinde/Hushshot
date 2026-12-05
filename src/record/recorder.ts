import type { RecordQuality, Settings } from '../lib/settings';
import { deleteRecording, putRecording, updateRecording, writeChunk, type RecordingMeta } from './store';

/**
 * The recorder, running in the offscreen document. It turns a tab-capture
 * stream id into a MediaStream (no screen picker), mixes the tab's sound and
 * the microphone, keeps the tab audible, and records WebM in one-second
 * chunks that are saved as they arrive.
 */

export type EndReason = 'stopped' | 'discarded' | 'tab-closed' | 'limit' | 'error';

export interface PrepareRequest {
  id: string;
  streamId: string;
  title: string;
  url: string;
  settings: Settings;
  /** E2E builds only: record a generated test pattern instead of a tab. */
  test?: boolean;
}

const SIZES: Record<RecordQuality, { w: number; h: number; bps: number }> = {
  '720p': { w: 1280, h: 720, bps: 4_000_000 },
  '1080p': { w: 1920, h: 1080, bps: 8_000_000 },
  '1440p': { w: 2560, h: 1440, bps: 14_000_000 },
};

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

function pickMime(withAudio: boolean): string {
  const options = withAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return options.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
}

/** A moving test pattern with a tone, used by the automated tests instead of a real tab. */
function testSource(cleanups: (() => void)[]): MediaStream {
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

async function tabSource(streamId: string, s: Settings): Promise<MediaStream> {
  const size = SIZES[s.recordQuality];
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  // Chrome's tab capture uses these legacy "mandatory" constraints. A stream id can be used once.
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: s.recordTabAudio ? ({ mandatory: source } as MediaTrackConstraints) : false,
      video: { mandatory: { ...source, maxWidth: size.w, maxHeight: size.h, maxFrameRate: 30 } } as MediaTrackConstraints,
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
  const cleanups: (() => void)[] = [];
  const streams: MediaStream[] = [];
  try {
    const tab = req.test && import.meta.env.MODE === 'e2e' ? testSource(cleanups) : await tabSource(req.streamId, s);
    streams.push(tab);
    const video = tab.getVideoTracks()[0];
    if (!video) throw new Error('Chrome gave no video for this tab.');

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
        if (!req.test) src.connect(audio.destination);
      }
      if (mic) audio.createMediaStreamSource(mic).connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }

    const mime = pickMime(tracks.length > 1);
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: SIZES[s.recordQuality].bps, audioBitsPerSecond: 128_000 });
    const settings = video.getSettings();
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
      source: 'tab',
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
    // The tab was closed (or Chrome stopped the capture): keep what was recorded.
    video.addEventListener('ended', () => void stopSelf('tab-closed'));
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
