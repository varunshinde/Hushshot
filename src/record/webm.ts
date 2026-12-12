/**
 * Chrome's MediaRecorder writes WebM files without a duration, so players
 * show "--:--" and can't seek well. This adds (or corrects) the Duration
 * element in the file's Segment Info header. Only the first few KB are
 * rewritten; the rest of the file is passed through untouched.
 */

const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;

interface Vint {
  value: number;
  length: number;
  unknown: boolean;
}

/** An EBML element ID: 1–4 bytes, the length marker is kept as part of the ID. */
export function readId(b: Uint8Array, pos: number): { id: number; length: number } | null {
  const first = b[pos];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23; // 1 for 0x80.., 2 for 0x40.., …
  if (length < 1 || length > 4 || pos + length > b.length) return null;
  let id = 0;
  for (let i = 0; i < length; i++) id = id * 256 + b[pos + i];
  return { id, length };
}

/** An EBML size: 1–8 bytes with the length marker removed. All ones means "unknown size". */
export function readSize(b: Uint8Array, pos: number): Vint | null {
  const first = b[pos];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23;
  if (length < 1 || length > 8 || pos + length > b.length) return null;
  let value = first & (0xff >> length);
  let allOnes = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[pos + i];
    if (b[pos + i] !== 0xff) allOnes = false;
  }
  return { value, length, unknown: allOnes };
}

/** Encode a size in the fewest bytes (at least `min`). */
function encodeSize(value: number, min = 1): Uint8Array {
  let length = min;
  while (length < 8 && value >= 2 ** (7 * length) - 1) length++;
  const out = new Uint8Array(length);
  let v = value;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (length - 1);
  return out;
}

export function readUint(b: Uint8Array, pos: number, len: number): number {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + b[pos + i];
  return v;
}

/** The Duration element: ID 0x4489, size 8, a big-endian float64 in timecode units. */
function durationElement(units: number): Uint8Array {
  const out = new Uint8Array(11);
  out.set([0x44, 0x89, 0x88]);
  new DataView(out.buffer).setFloat64(3, units);
  return out;
}

/**
 * Returns the header bytes with a Duration element set, or null if the header
 * isn't a WebM layout this understands (then the file is used as it is).
 */
export function patchDurationHeader(head: Uint8Array, durationMs: number): { bytes: Uint8Array; consumed: number } | null {
  let pos = 0;
  const ebml = readId(head, pos);
  if (!ebml || ebml.id !== 0x1a45dfa3) return null;
  const ebmlSize = readSize(head, pos + ebml.length);
  if (!ebmlSize || ebmlSize.unknown) return null;
  pos += ebml.length + ebmlSize.length + ebmlSize.value;

  const seg = readId(head, pos);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  const segSize = readSize(head, pos + seg.length);
  if (!segSize) return null;
  // A known Segment size would have to grow too; MediaRecorder always writes "unknown".
  if (!segSize.unknown) return null;
  pos += seg.length + segSize.length;

  // Find Info among the Segment's first children.
  while (pos < head.length) {
    const el = readId(head, pos);
    if (!el) return null;
    const size = readSize(head, pos + el.length);
    if (!size || size.unknown) return null;
    const dataStart = pos + el.length + size.length;
    const end = dataStart + size.value;
    if (el.id !== ID_INFO) {
      // Clusters come after Info; stop if we reach one.
      if (el.id === 0x1f43b675) return null;
      pos = end;
      continue;
    }
    if (end > head.length) return null;
    let scale = 1_000_000;
    const kept: Uint8Array[] = [];
    let c = dataStart;
    while (c < end) {
      const ce = readId(head, c);
      if (!ce) return null;
      const cs = readSize(head, c + ce.length);
      if (!cs || cs.unknown) return null;
      const cEnd = c + ce.length + cs.length + cs.value;
      if (ce.id === ID_TIMECODE_SCALE) scale = readUint(head, c + ce.length + cs.length, cs.value) || scale;
      if (ce.id !== ID_DURATION) kept.push(head.subarray(c, cEnd));
      c = cEnd;
    }
    const dur = durationElement((durationMs * 1_000_000) / scale);
    const bodyLen = kept.reduce((n, k) => n + k.length, 0) + dur.length;
    const infoId = head.subarray(pos, pos + el.length);
    const infoSize = encodeSize(bodyLen);
    const before = head.subarray(0, pos);
    const out = new Uint8Array(before.length + infoId.length + infoSize.length + bodyLen);
    let o = 0;
    for (const part of [before, infoId, infoSize, ...kept, dur]) {
      out.set(part, o);
      o += part.length;
    }
    return { bytes: out, consumed: end };
  }
  return null;
}

/** A copy of a WebM blob with its duration set. Falls back to the original blob. */
export async function withDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!(durationMs > 0)) return blob;
  const head = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  const patched = patchDurationHeader(head, durationMs);
  if (!patched) return blob;
  return new Blob([patched.bytes as BlobPart, blob.slice(patched.consumed)], { type: blob.type || 'video/webm' });
}

/** For tests: read the Duration (ms) from a header, or null. */
export function readDurationMs(head: Uint8Array): number | null {
  const p = patchDurationHeader(head, 1);
  if (!p) return null;
  // Walk to Info again and read the existing Duration, before it's replaced.
  let pos = 0;
  const ebml = readId(head, 0)!;
  const es = readSize(head, ebml.length)!;
  pos = ebml.length + es.length + es.value;
  const seg = readId(head, pos)!;
  const ss = readSize(head, pos + seg.length)!;
  pos += seg.length + ss.length;
  while (pos < head.length) {
    const el = readId(head, pos)!;
    const size = readSize(head, pos + el.length)!;
    const dataStart = pos + el.length + size.length;
    if (el.id === ID_INFO) {
      let scale = 1_000_000;
      let dur: number | null = null;
      let c = dataStart;
      while (c < dataStart + size.value) {
        const ce = readId(head, c)!;
        const cs = readSize(head, c + ce.length)!;
        const d = c + ce.length + cs.length;
        if (ce.id === ID_TIMECODE_SCALE) scale = readUint(head, d, cs.value);
        if (ce.id === ID_DURATION) dur = cs.value === 8 ? new DataView(head.buffer, head.byteOffset + d, 8).getFloat64(0) : new DataView(head.buffer, head.byteOffset + d, 4).getFloat32(0);
        c = d + cs.value;
      }
      return dur === null ? null : (dur * scale) / 1_000_000;
    }
    pos = dataStart + size.value;
  }
  return null;
}
