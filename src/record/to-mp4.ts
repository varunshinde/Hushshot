import { FileSystemWritableFileStreamTarget, Muxer } from 'mp4-muxer';
import { readId, readSize, readUint } from './webm';

/**
 * Turns a WebM recording into an MP4 (H.264 video, AAC sound) that plays in
 * QuickTime, Windows, VLC, phones and video editors. Everything happens on
 * this computer with Chrome's own video and audio encoders: the WebM is read
 * a piece at a time, decoded, encoded again and written straight to a file in
 * the extension's private storage, so even long recordings don't fill memory.
 */

// ---- reading WebM (as MediaRecorder writes it) ----

const ID = {
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  codecId: 0x86,
  codecPrivate: 0x63a2,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  audio: 0xe1,
  samplingFrequency: 0xb5,
  channels: 0x9f,
  cluster: 0x1f43b675,
  timecode: 0xe7,
  blockGroup: 0xa0,
  block: 0xa1,
  referenceBlock: 0xfb,
  simpleBlock: 0xa3,
} as const;

/** Elements whose children are read in place (everything else is a leaf or skipped). */
const CONTAINERS = new Set<number>([ID.segment, ID.info, ID.tracks, ID.trackEntry, ID.video, ID.audio, ID.cluster]);

export interface WebmTrack {
  number: number;
  type: 'video' | 'audio';
  codec: string;
  codecPrivate?: Uint8Array;
  width?: number;
  height?: number;
  sampleRate?: number;
  channels?: number;
}

export interface WebmFrame {
  track: number;
  /** Microseconds from the start of the file. */
  timestamp: number;
  key: boolean;
  data: Uint8Array;
  /** How far into the file this frame ends, in bytes. */
  end: number;
}

export type WebmItem = { kind: 'tracks'; tracks: WebmTrack[] } | ({ kind: 'frame' } & WebmFrame);

const SLICE = 4 * 1024 * 1024;

/** Reads a blob from start to end, a few MB at a time. */
class Reader {
  private buf = new Uint8Array(0);
  private bufStart = 0;
  pos = 0;
  constructor(private blob: Blob) {}
  get size() {
    return this.blob.size;
  }
  /** Make sure `n` bytes from `pos` are loaded; false if the file ends first. */
  async need(n: number): Promise<boolean> {
    const end = this.pos + n;
    if (end <= this.bufStart + this.buf.length) return true;
    if (end > this.blob.size) return false;
    const from = this.pos;
    const to = Math.min(this.blob.size, Math.max(end, from + SLICE));
    this.buf = new Uint8Array(await this.blob.slice(from, to).arrayBuffer());
    this.bufStart = from;
    return true;
  }
  /** The loaded bytes and the offset of `pos` within them (call need() first). */
  view(): { b: Uint8Array; at: number } {
    return { b: this.buf, at: this.pos - this.bufStart };
  }
  async bytes(n: number): Promise<Uint8Array> {
    if (!(await this.need(n))) throw new Error('The recording file ends early.');
    const { b, at } = this.view();
    this.pos += n;
    return b.slice(at, at + n);
  }
}

function floatOf(d: Uint8Array): number {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return d.byteLength === 4 ? v.getFloat32(0) : v.getFloat64(0);
}

/** The Block inside a BlockGroup, and whether the group refers to an earlier frame. */
function blockGroupParts(g: Uint8Array): { block: Uint8Array | null; hasReference: boolean } {
  let block: Uint8Array | null = null;
  let hasReference = false;
  let p = 0;
  while (p < g.length) {
    const id = readId(g, p);
    const size = id && readSize(g, p + id.length);
    if (!id || !size || size.unknown) break;
    const start = p + id.length + size.length;
    if (id.id === ID.block) block = g.subarray(start, start + size.value);
    if (id.id === ID.referenceBlock) hasReference = true;
    p = start + size.value;
  }
  return { block, hasReference };
}

/** Walk a WebM file and yield its tracks, then every frame in order. */
export async function* demuxWebm(blob: Blob): AsyncGenerator<WebmItem> {
  const r = new Reader(blob);
  let scale = 1_000_000; // nanoseconds per timecode unit
  let clusterTime = 0;
  const tracks: WebmTrack[] = [];
  let entry: Partial<WebmTrack> | null = null;
  let entryEnd = -1;
  let tracksSent = false;

  while (await r.need(2)) {
    // Header: ID (1–4 bytes) and size (1–8 bytes).
    await r.need(12);
    const { b, at } = r.view();
    const id = readId(b, at);
    const size = id && readSize(b, at + id.length);
    if (!id || !size) {
      // Damaged or cut-off data at the end of a recovered recording: stop here.
      break;
    }
    r.pos += id.length + size.length;

    // A finished TrackEntry: keep it.
    if (entry && r.pos - id.length - size.length >= entryEnd) {
      if (entry.number && entry.type && entry.codec) tracks.push(entry as WebmTrack);
      entry = null;
    }

    if (CONTAINERS.has(id.id)) {
      if (id.id === ID.trackEntry) {
        if (entry?.number && entry.type && entry.codec) tracks.push(entry as WebmTrack);
        entry = {};
        entryEnd = size.unknown ? Infinity : r.pos + size.value;
      }
      if (id.id === ID.cluster && !tracksSent) {
        if (entry?.number && entry.type && entry.codec) tracks.push(entry as WebmTrack);
        entry = null;
        tracksSent = true;
        yield { kind: 'tracks', tracks };
      }
      continue; // read the children in place
    }
    if (size.unknown) break; // only containers may have an unknown size

    const wanted =
      id.id === ID.simpleBlock ||
      id.id === ID.blockGroup ||
      id.id === ID.timecode ||
      id.id === ID.timecodeScale ||
      (entry && [ID.trackNumber, ID.trackType, ID.codecId, ID.codecPrivate, ID.pixelWidth, ID.pixelHeight, ID.samplingFrequency, ID.channels].includes(id.id as never));
    if (!wanted) {
      r.pos += size.value;
      continue;
    }
    if (!(await r.need(size.value))) break; // cut off mid-element
    const data = await r.bytes(size.value);

    switch (id.id) {
      case ID.timecodeScale:
        scale = readUint(data, 0, data.length) || scale;
        break;
      case ID.timecode:
        clusterTime = readUint(data, 0, data.length);
        break;
      case ID.trackNumber:
        entry!.number = readUint(data, 0, data.length);
        break;
      case ID.trackType: {
        const t = readUint(data, 0, data.length);
        entry!.type = t === 1 ? 'video' : t === 2 ? 'audio' : undefined;
        break;
      }
      case ID.codecId:
        entry!.codec = new TextDecoder().decode(data).replace(/\0+$/, '');
        break;
      case ID.codecPrivate:
        entry!.codecPrivate = data;
        break;
      case ID.pixelWidth:
        entry!.width = readUint(data, 0, data.length);
        break;
      case ID.pixelHeight:
        entry!.height = readUint(data, 0, data.length);
        break;
      case ID.samplingFrequency:
        entry!.sampleRate = floatOf(data);
        break;
      case ID.channels:
        entry!.channels = readUint(data, 0, data.length);
        break;
      default: {
        // A SimpleBlock carries its own key-frame flag. A BlockGroup holds a Block,
        // and it's a key frame unless the group also refers back to another frame.
        let block = data;
        let groupKey: boolean | null = null;
        if (id.id === ID.blockGroup) {
          const parts = blockGroupParts(data);
          if (!parts.block) break;
          block = parts.block;
          groupKey = !parts.hasReference;
        }
        // Block: track number, 16-bit relative time, flags, frame.
        const track = readSize(block, 0);
        if (!track || block.length < track.length + 3) break;
        const rel = new DataView(block.buffer, block.byteOffset + track.length, 2).getInt16(0);
        const flags = block[track.length + 2];
        if (flags & 0x06) throw new Error('This recording uses a WebM layout Hushshot can’t convert (laced frames).');
        yield {
          kind: 'frame',
          track: track.value,
          timestamp: Math.round(((clusterTime + rel) * scale) / 1000),
          key: groupKey ?? (flags & 0x80) !== 0,
          data: block.subarray(track.length + 3),
          end: r.pos,
        };
      }
    }
  }
  if (!tracksSent) yield { kind: 'tracks', tracks };
}

// ---- encoding MP4 ----

export interface ConvertOptions {
  /** 0–1, as the WebM is read. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

const DECODER_CODEC: Record<string, string> = { V_VP9: 'vp09.00.10.08', V_VP8: 'vp8', V_AV1: 'av01.0.08M.08' };

/** H.264 profiles to try, best first: High, Main, Baseline (all at level 5.2 for big screens). */
const AVC_CODECS = ['avc1.640034', 'avc1.4d0034', 'avc1.420034'];

function videoBitrate(w: number, h: number, fps: number): number {
  // About 0.12 bits per pixel per frame, enough for crisp text; at least 2 Mbps.
  return Math.round(Math.min(40_000_000, Math.max(2_000_000, w * h * fps * 0.12)));
}

/** Wait until a codec's queue has room, so frames don't pile up in memory. */
function room(codec: { readonly decodeQueueSize?: number; readonly encodeQueueSize?: number; addEventListener(t: 'dequeue', l: () => void): void; removeEventListener(t: 'dequeue', l: () => void): void }, max: number): Promise<void> {
  const size = () => codec.decodeQueueSize ?? codec.encodeQueueSize ?? 0;
  if (size() < max) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (size() < max) {
        codec.removeEventListener('dequeue', check);
        resolve();
      }
    };
    codec.addEventListener('dequeue', check);
  });
}

/**
 * Convert a WebM blob to MP4, written to `out` (a writable file stream).
 * Resolves when the file is complete; the stream is closed by the caller.
 */
export async function webmToMp4(webm: Blob, out: FileSystemWritableFileStream, opts: ConvertOptions = {}): Promise<{ width: number; height: number; audio: 'aac' | 'opus' | null }> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') throw new Error('This version of Chrome can’t convert video. Update Chrome and try again.');
  const items = demuxWebm(webm);
  const first = await items.next();
  if (first.done || first.value.kind !== 'tracks') throw new Error('This file isn’t a recording Hushshot can read.');
  const vTrack = first.value.tracks.find((t) => t.type === 'video');
  const aTrack = first.value.tracks.find((t) => t.type === 'audio');
  if (!vTrack) throw new Error('This recording has no video to convert.');
  const decoderCodec = DECODER_CODEC[vTrack.codec];
  if (!decoderCodec) throw new Error(`This recording's video (${vTrack.codec}) can't be converted.`);

  // H.264 needs even sizes.
  const width = Math.max(2, (vTrack.width ?? 1280) & ~1);
  const height = Math.max(2, (vTrack.height ?? 720) & ~1);
  const fps = 30;

  let encoderConfig: VideoEncoderConfig | null = null;
  for (const codec of AVC_CODECS) {
    const config: VideoEncoderConfig = { codec, width, height, bitrate: videoBitrate(width, height, fps), framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' };
    if ((await VideoEncoder.isConfigSupported(config)).supported) {
      encoderConfig = config;
      break;
    }
  }
  if (!encoderConfig) throw new Error('Chrome can’t make H.264 video on this computer, so MP4 isn’t available. Download the WebM instead.');

  // Sound: AAC plays everywhere; Opus in MP4 where Chrome has no AAC encoder (some Linux builds).
  let audioConfig: AudioEncoderConfig | null = null;
  let audioCodec: 'aac' | 'opus' | null = null;
  const sampleRate = Math.round(aTrack?.sampleRate ?? 48000);
  const channels = aTrack?.channels ?? 2;
  if (aTrack && aTrack.codec === 'A_OPUS' && typeof AudioEncoder !== 'undefined') {
    for (const [codec, kind] of [
      ['mp4a.40.2', 'aac'],
      ['opus', 'opus'],
    ] as const) {
      const config: AudioEncoderConfig = { codec, sampleRate, numberOfChannels: channels, bitrate: 128_000 };
      if ((await AudioEncoder.isConfigSupported(config)).supported) {
        audioConfig = config;
        audioCodec = kind;
        break;
      }
    }
  }

  const muxer = new Muxer({
    target: new FileSystemWritableFileStreamTarget(out),
    video: { codec: 'avc', width, height, frameRate: fps },
    audio: audioCodec ? { codec: audioCodec, sampleRate, numberOfChannels: channels } : undefined,
    // moov at the end: written straight to disk, no second copy in memory. Every player handles it.
    fastStart: false,
    firstTimestampBehavior: 'cross-track-offset',
  });

  let failure: unknown = null;
  const fail = (e: unknown) => {
    failure ??= e;
  };

  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: fail });
  encoder.configure(encoderConfig);

  // A window or screen recording can change size midway: such frames are scaled to the first size.
  let canvas: OffscreenCanvas | null = null;
  let lastKeyAt = -Infinity;
  const encodeFrame = (frame: VideoFrame) => {
    try {
      let f = frame;
      if (frame.displayWidth !== width || frame.displayHeight !== height) {
        canvas ??= new OffscreenCanvas(width, height);
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#000';
        g.fillRect(0, 0, width, height);
        const k = Math.min(width / frame.displayWidth, height / frame.displayHeight);
        const w = frame.displayWidth * k;
        const h = frame.displayHeight * k;
        g.drawImage(frame, (width - w) / 2, (height - h) / 2, w, h);
        f = new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
      }
      // A key frame every 2 seconds keeps seeking quick.
      const key = frame.timestamp - lastKeyAt >= 2_000_000;
      if (key) lastKeyAt = frame.timestamp;
      encoder.encode(f, { keyFrame: key });
      if (f !== frame) f.close();
    } catch (e) {
      fail(e);
    } finally {
      frame.close();
    }
  };
  const decoder = new VideoDecoder({ output: encodeFrame, error: fail });
  decoder.configure({ codec: decoderCodec, codedWidth: vTrack.width, codedHeight: vTrack.height });

  let aEncoder: AudioEncoder | null = null;
  let aDecoder: AudioDecoder | null = null;
  if (aTrack && audioConfig) {
    const enc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: fail });
    enc.configure(audioConfig);
    aEncoder = enc;
    aDecoder = new AudioDecoder({
      output: (data) => {
        try {
          enc.encode(data);
        } catch (e) {
          fail(e);
        } finally {
          data.close();
        }
      },
      error: fail,
    });
    aDecoder.configure({ codec: 'opus', sampleRate, numberOfChannels: channels, description: aTrack.codecPrivate });
  }

  // Each frame lasts until the next one on its track; hold one back to know that.
  const held = new Map<number, WebmFrame>();
  const send = (f: WebmFrame, nextTimestamp: number | null) => {
    const duration = nextTimestamp !== null && nextTimestamp > f.timestamp ? nextTimestamp - f.timestamp : f.track === vTrack.number ? 33_333 : 20_000;
    if (f.track === vTrack.number) {
      decoder.decode(new EncodedVideoChunk({ type: f.key ? 'key' : 'delta', timestamp: f.timestamp, duration, data: f.data }));
    } else if (aDecoder && f.track === aTrack?.number) {
      aDecoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: f.timestamp, duration, data: f.data }));
    }
  };

  let seenKey = false;
  let lastProgress = 0;
  for await (const item of items) {
    if (failure) break;
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (item.kind !== 'frame') continue;
    // Decoding has to begin at a key frame.
    if (item.track === vTrack.number && !seenKey) {
      if (!item.key) continue;
      seenKey = true;
    }
    const prev = held.get(item.track);
    if (prev) send(prev, item.timestamp);
    held.set(item.track, item);
    await room(decoder, 8);
    await room(encoder, 8);
    if (aDecoder) await room(aDecoder, 32);
    if (aEncoder) await room(aEncoder, 32);
    const fraction = webm.size ? item.end / webm.size : 0;
    if (fraction - lastProgress >= 0.01) {
      lastProgress = fraction;
      opts.onProgress?.(Math.min(0.99, fraction));
    }
  }
  for (const f of held.values()) send(f, null);
  if (!seenKey && !failure) throw new Error('This recording has no video frames to convert.');

  await decoder.flush().catch(fail);
  await aDecoder?.flush().catch(fail);
  await encoder.flush().catch(fail);
  await aEncoder?.flush().catch(fail);
  decoder.close();
  encoder.close();
  aDecoder?.close();
  aEncoder?.close();
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  muxer.finalize();
  opts.onProgress?.(1);
  return { width, height, audio: audioCodec };
}
