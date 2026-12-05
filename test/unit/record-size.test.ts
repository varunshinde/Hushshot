import { describe, expect, it } from 'vitest';
import { bitrateFor, targetSize } from '../../src/record/recorder';

describe('recording size', () => {
  it('records a Retina tab at its real pixels, within the limit', () => {
    // 1512×864 CSS px at 2× = 3024×1728 device px; 1440p limit → 2520×1440.
    expect(targetSize({ w: 1512, h: 864, dpr: 2 }, '1440p')).toEqual({ w: 2520, h: 1440 });
    expect(targetSize({ w: 1512, h: 864, dpr: 2 }, '1080p')).toEqual({ w: 1890, h: 1080 });
  });

  it('keeps small tabs at their own size, never upscaling', () => {
    expect(targetSize({ w: 1000, h: 600, dpr: 1 }, '1440p')).toEqual({ w: 1000, h: 600 });
  });

  it('handles portrait tabs and keeps sizes even', () => {
    const t = targetSize({ w: 701, h: 1301, dpr: 2 }, '1080p');
    expect(t.h).toBeLessThanOrEqual(1920);
    expect(t.w).toBeLessThanOrEqual(1080);
    expect(t.w % 2 + (t.h % 2)).toBe(0);
  });

  it('scales the bitrate with the size, within 3–20 Mbit/s', () => {
    expect(bitrateFor(640, 360)).toBe(3_000_000);
    expect(bitrateFor(1920, 1080)).toBeGreaterThan(9_000_000);
    expect(bitrateFor(3840, 2160)).toBe(20_000_000);
  });
});
