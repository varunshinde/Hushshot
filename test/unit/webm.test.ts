import { describe, expect, it } from 'vitest';
import { patchDurationHeader, readDurationMs, withDuration } from '../../src/record/webm';

const bytes = (...parts: (number[] | Uint8Array)[]) => new Uint8Array(parts.flatMap((p) => [...p]));
const text = (s: string) => [...new TextEncoder().encode(s)];

/** A WebM header shaped like Chrome's MediaRecorder output: unknown-size Segment, Info without Duration. */
function header(muxingApp = 'Chrome') {
  const app = text(muxingApp);
  const appEl = app.length < 127 ? [0x4d, 0x80, 0x80 | app.length, ...app] : [0x4d, 0x80, 0x40 | (app.length >> 8), app.length & 0xff, ...app];
  const info = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, ...appEl]; // TimecodeScale = 1,000,000
  const infoSize = info.length < 127 ? [0x80 | info.length] : [0x40 | (info.length >> 8), info.length & 0xff];
  return bytes(
    [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01], // EBML header
    [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], // Segment, unknown size
    [0x15, 0x49, 0xa9, 0x66, ...infoSize, ...info], // Info
    [0x16, 0x54, 0xae, 0x6b, 0x80], // Tracks (empty)
    [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00], // Cluster
  );
}

describe('WebM duration', () => {
  it('adds a Duration to a MediaRecorder-style header', async () => {
    const h = header();
    expect(readDurationMs(h)).toBeNull();
    const out = new Uint8Array(await (await withDuration(new Blob([h], { type: 'video/webm' }), 4321)).arrayBuffer());
    expect(readDurationMs(out)).toBeCloseTo(4321, 6);
    // Everything after Info is unchanged.
    expect([...out.slice(-20)]).toEqual([...h.slice(-20)]);
    expect(out.length).toBe(h.length + 11);
  });

  it('replaces an existing Duration instead of adding a second one', async () => {
    const once = new Uint8Array(await (await withDuration(new Blob([header()]), 1000)).arrayBuffer());
    const twice = new Uint8Array(await (await withDuration(new Blob([once]), 2500)).arrayBuffer());
    expect(readDurationMs(twice)).toBeCloseTo(2500, 6);
    expect(twice.length).toBe(once.length);
  });

  it('grows the Info size field when it no longer fits in one byte', () => {
    const h = header('x'.repeat(110)); // Info body 120 bytes: +11 needs a 2-byte size
    const p = patchDurationHeader(h, 60_000)!;
    expect(p).not.toBeNull();
    expect(readDurationMs(p.bytes)).toBeCloseTo(60_000, 6);
  });

  it('leaves files it does not understand alone', async () => {
    const junk = new Blob([new Uint8Array([1, 2, 3, 4, 5])]);
    expect(await withDuration(junk, 1000)).toBe(junk);
    expect(await withDuration(new Blob([header()]), 0)).toBeInstanceOf(Blob);
  });
});
