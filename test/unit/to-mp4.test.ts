import { describe, expect, it } from 'vitest';
import { demuxWebm, type WebmItem } from '../../src/record/to-mp4';

/** A tiny EBML writer: element = ID bytes + size (8-byte vint for "unknown") + body. */
const el = (id: number[], body: Uint8Array | number[] = [], unknown = false): Uint8Array => {
  const b = body instanceof Uint8Array ? body : new Uint8Array(body);
  const size = unknown ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff] : b.length < 127 ? [0x80 | b.length] : [0x40 | (b.length >> 8), b.length & 0xff];
  return new Uint8Array([...id, ...size, ...b]);
};
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const text = (s: string) => new TextEncoder().encode(s);
/** Block body: track 1 (0x81), relative time, flags, frame bytes. */
const block = (rel: number, flags: number, frame: number[]) => new Uint8Array([0x81, (rel >> 8) & 0xff, rel & 0xff, flags, ...frame]);

function webm(clusterBody: Uint8Array): Blob {
  const header = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], text('webm')));
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]));
  const video = el([0xe0], cat(el([0xb0], [0x02, 0x80]), el([0xba], [0x01, 0x68])));
  const track = el([0xae], cat(el([0xd7], [1]), el([0x83], [1]), el([0x86], text('V_VP9')), video));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], track);
  const cluster = el([0x1f, 0x43, 0xb6, 0x75], cat(el([0xe7], [0]), clusterBody), true);
  return new Blob([cat(header, el([0x18, 0x53, 0x80, 0x67], cat(info, tracks, cluster), true))]);
}

async function frames(b: Blob) {
  const items: WebmItem[] = [];
  for await (const it of demuxWebm(b)) items.push(it);
  return items;
}

describe('demuxWebm', () => {
  it('reads the tracks and SimpleBlocks with their key-frame flag and time', async () => {
    const items = await frames(webm(cat(el([0xa3], block(0, 0x80, [1, 2, 3])), el([0xa3], block(33, 0x00, [4])))));
    expect(items[0]).toMatchObject({ kind: 'tracks', tracks: [{ number: 1, type: 'video', codec: 'V_VP9', width: 640, height: 360 }] });
    expect(items.slice(1)).toMatchObject([
      { kind: 'frame', track: 1, timestamp: 0, key: true },
      { kind: 'frame', track: 1, timestamp: 33_000, key: false },
    ]);
    expect([...(items[1] as { data: Uint8Array }).data]).toEqual([1, 2, 3]);
  });

  it('treats a BlockGroup with no ReferenceBlock as a key frame (Chrome writes the first frame this way)', async () => {
    const items = await frames(
      webm(
        cat(
          el([0xa0], el([0xa1], block(0, 0x00, [9]))),
          el([0xa0], cat(el([0xa1], block(33, 0x00, [8])), el([0xfb], [0xdf]))),
          el([0xa3], block(66, 0x80, [7])),
        ),
      ),
    );
    expect(items.slice(1).map((i) => (i.kind === 'frame' ? [i.timestamp, i.key] : null))).toEqual([
      [0, true],
      [33_000, false],
      [66_000, true],
    ]);
  });

  it('stops quietly at a cut-off end, as in a recording recovered after a crash', async () => {
    const whole = await webm(cat(el([0xa3], block(0, 0x80, [1, 2, 3])), el([0xa3], block(33, 0, [4, 5, 6])))).arrayBuffer();
    const items = await frames(new Blob([whole.slice(0, whole.byteLength - 2)]));
    expect(items.filter((i) => i.kind === 'frame')).toHaveLength(1);
  });
});
