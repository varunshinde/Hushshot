import { describe, expect, it } from 'vitest';
import { copyScale } from '../../src/lib/export/exporter';
import { stampDate, stampRows } from '../../src/lib/image/stamp';

/** Every character 10 wide. */
const m = (s: string) => s.length * 10;

describe('page address and date strip', () => {
  it('uses one line when both fit', () => {
    expect(stampRows('https://a.com', '1 Jan', 400, 20, m)).toEqual([{ left: 'https://a.com', right: '1 Jan' }]);
    expect(stampRows('https://a.com', '', 130, 20, m)).toEqual([{ left: 'https://a.com' }]);
  });

  it('wraps a long address without losing any of it, with the date below', () => {
    const url = 'https://example.com/' + 'abcdefghij'.repeat(5);
    const rows = stampRows(url, '1 Jan', 250, 20, m);
    expect(rows.at(-1)).toEqual({ left: '1 Jan' });
    expect(rows.slice(0, -1).map((r) => r.left).join('')).toBe(url);
    for (const r of rows) expect(m(r.left)).toBeLessThanOrEqual(250);
  });

  it('shortens an endless address, and always ends', () => {
    const rows = stampRows('data:' + 'x'.repeat(100_000), '1 Jan', 300, 20, m);
    expect(rows).toHaveLength(5);
    expect(rows[3].left.endsWith('…')).toBe(true);
    expect(stampRows('https://a.com', 'x', 1, 20, m).length).toBeLessThanOrEqual(5); // narrower than a letter
    expect(stampRows('', '', 100, 20, m)).toEqual([]);
    expect(stampRows('', '1 Jan', 100, 20, m)).toEqual([{ left: '1 Jan' }]);
  });

  it('writes the date as chosen', () => {
    const at = Date.UTC(2026, 11, 25, 9, 2, 33, 456);
    expect(stampDate(at, 'iso')).toBe('2026-12-25T09:02:33Z');
    expect(stampDate(at, 'none')).toBe('');
    expect(stampDate(at, 'date', 'en-GB')).toBe('25 Dec 2026');
    expect(stampDate(at, 'datetime', 'en-GB')).toMatch(/^2[56] Dec 2026, \d\d:\d\d$/);
  });
});

describe('copied image size', () => {
  it('is full size whenever it fits', () => {
    expect(copyScale(2560, 7644, false)).toBe(1);
    expect(copyScale(5000, 5000, true)).toBe(1);
    expect(copyScale(7000, 16384, false)).toBe(1);
  });

  it('shrinks to every limit, never above it', () => {
    for (const [w, h, docs, px] of [
      [2560, 20000, false, 120e6],
      [2560, 12000, true, 25e6],
      [16384, 16000, false, 120e6],
      [5120, 120000, true, 25e6],
    ] as const) {
      const k = copyScale(w, h, docs);
      expect(k).toBeGreaterThan(0);
      expect(k).toBeLessThan(1);
      expect(Math.ceil(w * k) * Math.ceil(h * k)).toBeLessThanOrEqual(px);
      expect(Math.ceil(h * k)).toBeLessThanOrEqual(16384);
    }
  });
});
