import { describe, expect, it } from 'vitest';
import { mapRow, pageUnits, PagePlanner, withoutMarks, type PageMode, type PageUnit, type RowScan } from '../../src/lib/image/pages';
import type { Interval, Word } from '../../src/lib/types';

/** 20px text lines every 32px, like a paragraph. */
const para = (from: number, to: number): PageUnit[] => {
  const out: PageUnit[] = [];
  for (let y = from; y + 20 <= to; y += 32) out.push({ kind: 'text', y0: y, y1: y + 20 });
  return out;
};
const scan = (total: number, blank: Interval[]): RowScan => {
  const busy = new Float32Array(total).fill(4);
  for (const [a, b] of blank) busy.fill(0, a, b);
  return { blank, busy, background: [255, 255, 255] };
};
const planner = (total: number, units: PageUnit[], mode: PageMode = 'fit', blank: Interval[] = [], capacity = 1000, overlap = 0) =>
  new PagePlanner(total, units, scan(total, blank), { capacity, mode, scale: 1, overlap });
const through = (cuts: number[], [a, b]: Interval) => cuts.filter((c) => c > a && c < b);
const heights = (total: number, cuts: number[]) => [0, ...cuts].map((y, i) => (cuts[i] ?? total) - y);

describe('PDF page breaks', () => {
  it('leaves a capture that fits one page alone', () => {
    expect(planner(1000, para(0, 1000)).plan()).toEqual([]);
  });

  it('never cuts a line of text and never overfills a page', () => {
    const units = para(0, 30000);
    for (const mode of ['fit', 'even'] as const) {
      const cuts = planner(30000, units, mode).plan();
      for (const h of heights(30000, cuts)) expect(h).toBeLessThanOrEqual(1000);
      for (const u of units) expect(through(cuts, [u.y0, u.y1])).toEqual([]);
      expect(cuts.length).toBeLessThanOrEqual(31);
    }
  });

  it('moves a picture to the next page instead of cutting it, however much room that leaves', () => {
    const picture: PageUnit = { kind: 'picture', y0: 600, y1: 1300 };
    const cuts = planner(3000, [...para(0, 580), picture, ...para(1320, 3000)]).plan();
    expect(through(cuts, [600, 1300])).toEqual([]);
    expect(cuts[0]).toBeGreaterThanOrEqual(572);
    expect(cuts[0]).toBeLessThanOrEqual(600);
  });

  it('ends an earlier page sooner when that keeps a later picture whole', () => {
    // Filling page 1 to the brim would leave the second picture straddling page 2's end.
    const pics: PageUnit[] = [{ kind: 'picture', y0: 100, y1: 900 }, { kind: 'picture', y0: 1150, y1: 1890 }];
    const cuts = planner(2600, [...pics, ...para(920, 1140), ...para(1910, 2600)]).plan();
    for (const p of pics) expect(through(cuts, [p.y0, p.y1])).toEqual([]);
  });

  it('breaks through something taller than a page without giving up on the rest', () => {
    const cuts = planner(4000, [{ kind: 'picture', y0: 500, y1: 2900 }, ...para(2920, 4000)]).plan();
    for (const h of heights(4000, cuts)) expect(h).toBeLessThanOrEqual(1000);
  });

  it('prefers the blank area between sections, not a scrap of the next section', () => {
    const cuts = planner(1800, [...para(0, 700), ...para(900, 1800)], 'fit', [[700, 900]]).plan();
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toBeGreaterThan(720);
    expect(cuts[0]).toBeLessThan(880);
  });

  it('cuts the fewest lines when every row crosses one', () => {
    const left: PageUnit[] = [];
    const right: PageUnit[] = [];
    for (let y = 0; y < 3000; y += 30) left.push({ kind: 'text', y0: y, y1: y + 24 }), right.push({ kind: 'text', y0: y + 15, y1: y + 39 });
    const cuts = planner(2900, [...left, ...right]).plan();
    for (const c of cuts) expect([...left, ...right].filter((u) => c > u.y0 && c < u.y1)).toHaveLength(1);
  });

  it('finds the edge between table rows that meet at a fraction of a pixel', () => {
    const rows: PageUnit[] = Array.from({ length: 40 }, (_, i) => ({ kind: 'row', y0: i * 75.3, y1: (i + 1) * 75.3 }));
    const p = planner(3012, rows);
    const cuts = p.plan();
    expect(cuts.length).toBeGreaterThan(2);
    for (const c of cuts) expect(p.cutsThrough(c)).toBe(false);
  });

  it('does not leave a nearly empty last page when the other pages can end sooner', () => {
    const cuts = planner(4020, para(0, 4020)).plan();
    expect(heights(4020, cuts).at(-1)).toBeGreaterThan(100);
  });

  it('copes with tiny pages and captures', () => {
    for (const mode of ['fit', 'even'] as const) {
      expect(planner(1, [], mode).plan()).toEqual([]);
      for (const h of heights(333, planner(333, [], mode, [], 50).plan())) expect(h).toBeLessThanOrEqual(50);
    }
  });
});

describe('breaks placed by hand', () => {
  const units = para(0, 5000);

  it('stay where they are, and the rest is planned around them', () => {
    const cuts = planner(5000, units).plan([410, 3000]);
    expect(cuts).toContain(410);
    expect(cuts).toContain(3000);
    expect(cuts.filter((c) => c < 410)).toEqual([]);
    for (const h of heights(5000, cuts.filter((c) => c >= 3000)).slice(1)) expect(h).toBeLessThanOrEqual(1000);
  });

  it('can make a page taller than usual when pages fit their content, but not on paper', () => {
    expect(planner(5000, units).plan([1700])[0]).toBe(1700);
    expect(planner(5000, units).maxBreak(0)).toBe(2000);
    expect(planner(5000, units).plan([4000]).length).toBeGreaterThan(2);
    expect(planner(5000, units, 'even').maxBreak(0)).toBe(1000);
    expect(planner(5000, units, 'even').plan([1700])[0]).toBeLessThanOrEqual(1000);
    // Blank space on a paper page can give way.
    expect(planner(5000, units, 'even', [[300, 500]]).maxBreak(0)).toBe(1090);
  });

  it('snap to a clear row: the next gap in text, the edge of a picture', () => {
    const p = planner(3000, [...para(0, 600), { kind: 'picture', y0: 640, y1: 1200 }, ...para(1240, 3000)]);
    expect(p.cutsThrough(p.snap(74, 1, 2999))).toBe(false);
    expect(Math.abs(p.snap(74, 1, 2999) - 74)).toBeLessThan(32);
    expect(p.snap(700, 1, 2999)).toBeLessThanOrEqual(640);
    expect(p.snap(1150, 1, 2999)).toBeGreaterThanOrEqual(1200);
    expect(p.snap(700, 660, 900)).toBeGreaterThanOrEqual(660);
    expect(p.cutsThrough(900)).toBe(true);
    expect(p.cutsThrough(1220)).toBe(false);
  });
});

describe('paper pages', () => {
  const blank: Interval[] = [[200, 300], [600, 700]];

  it('spread the space left over across blank areas', () => {
    const p = planner(5000, [], 'even', blank);
    const s = p.strips(0, 900)!;
    expect(s.map((x) => x.out)).toEqual([200, 150, 300, 150, 200]);
    expect(s.reduce((n, x) => n + x.out, 0)).toBe(1000);
    expect(mapRow(s, 100)).toBe(100);
    expect(mapRow(s, 400)).toBe(450);
    expect(mapRow(s, 750)).toBe(850);
  });

  it('tighten blank areas when a page is slightly too long', () => {
    const s = planner(5000, [], 'even', blank).strips(0, 1060)!;
    expect(s.reduce((n, x) => n + x.out, 0)).toBe(1000);
    expect(s.filter((x) => x.out !== x.h)).toHaveLength(2);
  });

  it('never stretch a blank area beyond reason, inside a box, or on the last page', () => {
    expect(planner(5000, [], 'even', blank).strips(0, 500)!.reduce((n, x) => n + x.out, 0)).toBe(660);
    expect(planner(5000, [{ kind: 'box', y0: 150, y1: 750 }], 'even', blank).strips(0, 900)).toBeNull();
    expect(planner(900, [], 'even', blank).strips(0, 900)).toBeNull();
    expect(planner(5000, [], 'fit', blank).strips(0, 900)).toBeNull();
  });

  it('every planned page fits its paper, also with rows repeated between pages', () => {
    const units = para(0, 8000).filter((u) => !blank.some(([a, b]) => u.y1 > a && u.y0 < b));
    const p = planner(8000, units, 'even', blank, 960, 40);
    const cuts = p.plan();
    [0, ...cuts].forEach((y, i) => {
      const y0 = Math.max(0, y - (i ? 40 : 0));
      const y1 = cuts[i] ?? 8000;
      const h = p.strips(y0, y1)?.reduce((n, x) => n + x.out, 0) ?? y1 - y0;
      expect(h).toBeLessThanOrEqual(i ? 1000 : 960);
    });
  });

  it('keep blank areas under an annotation as they are', () => {
    expect(withoutMarks([[100, 300]], [[150.5, 200.2]])).toEqual([[100, 150], [201, 300]]);
    expect(withoutMarks([[100, 300]], [[50, 400]])).toEqual([]);
  });
});

describe('what belongs together', () => {
  let line = 0;
  const text = (block: number, y: number, h: number, tag?: string, x = 100, n = 6): Word[] => {
    line++;
    return Array.from({ length: n }, (_, i) => ({ text: 'word', x: x + i * 50, y, w: 45, h, source: 'dom', conf: 100, line, block, tag }));
  };
  const area = { x: 0, y: 0, width: 1000, height: 2000 };

  it('keeps a heading with its label, its text and its picture', () => {
    const words = [...text(1, 400, 14, 'p', 100, 1), ...text(2, 424, 40, 'h2'), ...text(3, 480, 20, 'p'), ...text(3, 510, 20, 'p'), ...text(4, 900, 20, 'p'), ...text(4, 930, 20, 'p')];
    const u = pageUnits({ words, units: [{ kind: 'picture', x: 100, y: 560, width: 600, height: 300 }], forbidden: [], marks: [] }, area, 1);
    expect(u.find((x) => x.kind === 'heading')).toEqual({ kind: 'heading', y0: 400, y1: 530 });
    expect(u.find((x) => x.kind === 'pair')).toEqual({ kind: 'pair', y0: 400, y1: 860 });
  });

  it('keeps a heading with the first row of its table', () => {
    const words = [...text(1, 100, 40, 'h2'), ...[160, 190, 220, 250].flatMap((y) => text(2, y, 20))];
    const rows = [0, 1, 2].map((i) => ({ kind: 'row' as const, x: 100, y: 300 + i * 60, width: 700, height: 60 }));
    expect(pageUnits({ words, units: rows, forbidden: [], marks: [] }, area, 1).find((x) => x.kind === 'pair')).toEqual({ kind: 'pair', y0: 100, y1: 360 });
  });

  it('recognises large text as a heading even without a heading tag', () => {
    const words = [...text(1, 100, 44), ...[160, 190, 220, 250].flatMap((y) => text(2, y, 20))];
    expect(pageUnits({ words, forbidden: [], marks: [] }, area, 1).find((x) => x.kind === 'heading')).toMatchObject({ y0: 100, y1: 240 });
  });

  it('ignores what a crop leaves out and counts rows from the top of the crop', () => {
    const units = [{ kind: 'picture' as const, x: 0, y: 500, width: 300, height: 200 }, { kind: 'picture' as const, x: 600, y: 500, width: 300, height: 200 }];
    const u = pageUnits({ words: [], units, forbidden: [], marks: [] }, { x: 0, y: 400, width: 400, height: 900 }, 1);
    expect(u).toEqual([{ kind: 'picture', y0: 100, y1: 300 }]);
  });

  it('still protects pictures in captures made before page layout was recorded', () => {
    const u = pageUnits({ words: [], forbidden: [[500, 900], [1000, 1030]], marks: [] }, area, 1);
    expect(u.map((x) => x.kind)).toEqual(['picture', 'control']);
  });
});
