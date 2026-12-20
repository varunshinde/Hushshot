import type { Interval, LayoutUnit, Rect, Word } from '../types';
import { groupLines, type Line } from '../text/words';

/**
 * PDF page breaks. All breaks of a document are chosen together, so a page can
 * end a little early when that keeps a picture, a table row or a heading and
 * its text in one piece further down.
 *
 * Every possible break row gets a cost: high inside a line of text or a
 * picture, low in a blank area between sections. A page also costs more the
 * further it is from full. The cheapest set of breaks wins.
 *
 * Pages either end where their content does ('fit'), or are all the same size
 * ('even'): then blank areas between sections grow or shrink to fill the page.
 */

export type PageMode = 'fit' | 'even';

type UnitKind = LayoutUnit['kind'] | 'text' | 'control' | 'mark' | 'heading' | 'pair' | 'para';

/** Rows a break shouldn't go through. */
export interface PageUnit {
  kind: UnitKind;
  y0: number;
  y1: number;
}

/** Cost of a break through each kind of thing. */
const WEIGHT: Record<UnitKind, number> = {
  text: 1000,
  control: 500,
  mark: 500,
  picture: 400,
  code: 250,
  box: 250,
  row: 200,
  heading: 160,
  pair: 140,
  group: 120,
  para: 40,
};
/** Kinds where a break visibly cuts something, rather than only separating things that belong together. */
const VISIBLE = new Set<UnitKind>(['text', 'control', 'mark', 'picture', 'code', 'box', 'row']);

export interface RowScan {
  /** Runs of rows that look exactly like the row above, so they can be repeated or left out unseen. */
  blank: Interval[];
  /** How busy each row is: 0 for a blank row, up to 8. */
  busy: Float32Array;
  /** Most common colour, as 0–255 RGB. */
  background: [number, number, number];
}

export interface UnitSource {
  words: Word[];
  /** Layout boxes from the page; missing in older captures. */
  units?: LayoutUnit[];
  /** Rows taken by text lines, images and controls, whatever their kind. */
  forbidden: Interval[];
  /** Annotations, which shouldn't be cut either. */
  marks: Rect[];
}

const HEADING = /^h[1-6]$/;

/** Everything in `area` a page break should avoid, relative to its top. `scale` is image px per CSS px. */
export function pageUnits(src: UnitSource, area: Rect, scale: number): PageUnit[] {
  const inArea = (x: number, w: number) => x < area.x + area.width && x + w > area.x;
  const out: PageUnit[] = [];
  const add = (kind: UnitKind, y0: number, y1: number) => {
    if (y1 > area.y && y0 < area.y + area.height) out.push({ kind, y0: y0 - area.y, y1: y1 - area.y });
  };
  const lines = groupLines(src.words).filter((l) => inArea(l.x, l.w));
  for (const l of lines) add('text', l.y + Math.min(1, l.h * 0.1), l.y + l.h - Math.min(1, l.h * 0.1));

  const boxes = (src.units ?? []).filter((u) => inArea(u.x, u.width));
  for (const u of boxes) add(u.kind, u.y, u.y + u.height);
  for (const [a, b] of src.forbidden) {
    if (b - a <= 64 * scale) add('control', a + 1, b - 1);
    else if (!src.units) add('picture', a, b);
  }
  for (const m of src.marks) if (inArea(m.x, m.width)) add('mark', m.y, m.y + m.height);

  const byTop = [...lines].sort((a, b) => a.y - b.y);
  const headings = findHeadings(byTop, scale);
  const introduced = boxes
    .filter((u) => u.kind === 'row' || (u.kind === 'code' && u.height > 60 * scale) || (/^(picture|box)$/.test(u.kind) && u.height > 150 * scale))
    .sort((a, b) => a.y - b.y || b.height - a.height);
  for (const h of headings) {
    add('heading', h.y0, h.y1);
    // A heading also stays with the picture, code or panel it introduces, or the first row of its table.
    const next = introduced.find((b) => b.y > h.y0 + 20 * scale && b.y < h.y1 + 240 * scale && b.x < h.x1 && b.x + b.width > h.x0);
    if (next) add('pair', h.y0, next.y + next.height);
  }
  for (const p of paragraphs(byTop)) add('para', p[0], p[1]);
  return out;
}

/** Headings with the small label above them and the first lines of text below. */
function findHeadings(byTop: Line[], scale: number) {
  const heights = byTop.map((l) => l.h).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1] ?? 0;
  const blocks = new Map<number, Line[]>();
  for (const l of byTop) blocks.set(l.block, [...(blocks.get(l.block) ?? []), l]);
  const out: { y0: number; y1: number; x0: number; x1: number }[] = [];
  for (const ls of blocks.values()) {
    const tagged = HEADING.test(ls[0].tag ?? '');
    const large = ls.length <= 3 && Math.min(...ls.map((l) => l.h)) >= usual * 1.6 && ls.reduce((n, l) => n + l.words.length, 0) <= 14;
    if (!tagged && !large) continue;
    const x0 = Math.min(...ls.map((l) => l.x));
    const x1 = Math.max(...ls.map((l) => l.x + l.w));
    const top = ls[0].y;
    const bottom = Math.max(...ls.map((l) => l.y + l.h));
    let y0 = top;
    for (let i = firstAtOrAfter(byTop, top) - 1; i >= 0 && byTop[i].y > top - 90 * scale; i--) {
      const l = byTop[i];
      if (l.y + l.h <= top + 2 * scale && top - (l.y + l.h) < 48 * scale && l.h < 30 * scale && l.h < ls[0].h && Math.abs(l.x - x0) < 40 * scale) {
        y0 = l.y;
        break;
      }
    }
    let y1 = bottom;
    let after = 0;
    for (let i = firstAtOrAfter(byTop, bottom - 2 * scale); i < byTop.length && after < 3; i++) {
      const l = byTop[i];
      if (l.y - bottom > 120 * scale) break;
      if (l.x > x1 + 200 * scale || l.x + l.w < x0 - 200 * scale) continue;
      y1 = Math.max(y1, l.y + l.h);
      after++;
    }
    out.push({ y0, y1: after ? y1 : bottom + 40 * scale, x0, x1 });
  }
  return out;
}

function firstAtOrAfter(byTop: Line[], y: number): number {
  let lo = 0;
  let hi = byTop.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (byTop[mid].y < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Short paragraphs stay whole; longer ones don't leave a single line behind on either page. */
function paragraphs(byTop: Line[]): Interval[] {
  const blocks = new Map<number, Line[]>();
  for (const l of byTop) {
    const b = blocks.get(l.block);
    if (b) b.push(l);
    else blocks.set(l.block, [l]);
  }
  const out: Interval[] = [];
  for (const ls of blocks.values()) {
    const n = ls.length;
    if (n < 2) continue;
    const end = (i: number) => ls[i].y + ls[i].h;
    if (n <= 3) out.push([ls[0].y, end(n - 1)]);
    else out.push([ls[0].y, end(1)], [ls[n - 2].y, end(n - 1)]);
  }
  return out;
}

/** One strip of a page: `h` source rows starting at `y`, shown `out` rows tall. Only blank strips differ. */
export interface PageStrip {
  y: number;
  h: number;
  out: number;
}

export interface PlannerOptions {
  /** Rows that fit on one page. */
  capacity: number;
  mode: PageMode;
  /** Image px per CSS px. */
  scale: number;
  /** Rows of the previous page repeated at the top of each page. */
  overlap?: number;
  /** Tallest page the user can make by hand in 'fit' mode. Default twice the capacity. */
  maxPage?: number;
}

export class PagePlanner {
  readonly mode: PageMode;
  readonly capacity: number;
  private readonly overlap: number;
  private readonly maxPage: number;
  private readonly cost: Float64Array;
  private readonly soft: Float32Array;
  private readonly visible: Uint8Array;
  /** Blank areas that may change size, and running totals of how much they can grow or shrink. */
  private readonly glue: Interval[] = [];
  private readonly grow: Float64Array;
  private readonly shrink: Float64Array;

  constructor(
    readonly total: number,
    units: PageUnit[],
    private readonly rows: RowScan | null,
    private readonly o: PlannerOptions,
  ) {
    const H = total;
    const px = o.scale;
    this.mode = o.mode;
    this.overlap = o.overlap ?? 0;
    const cap = (this.capacity = Math.max(1, Math.floor(o.capacity)));
    this.maxPage = Math.max(cap, Math.floor(o.maxPage ?? cap * 2));

    // Things taller than a page can't be kept whole, so they don't count.
    const seen = new Set<string>();
    const kept = units.filter((u) => {
      const h = u.y1 - u.y0;
      const key = `${u.kind}${Math.round(u.y0)}-${Math.round(u.y1)}`;
      if (h <= 0 || h > (u.kind === 'text' ? cap * 0.25 : u.kind === 'pair' ? cap * 0.6 : cap) || seen.has(key)) return false;
      return !!seen.add(key);
    });
    const delta = new Float64Array(H + 2);
    const cuts = new Int32Array(H + 2);
    const edge = new Float32Array(H + 1).fill(Infinity);
    for (const u of kept) {
      // Rounded, so neighbours that meet at a fraction of a pixel still have a free row between them.
      const a = Math.max(0, Math.round(u.y0) + 1);
      const b = Math.min(H + 1, Math.round(u.y1));
      if (b <= a) continue;
      const tall = (u.kind === 'box' || u.kind === 'group') && u.y1 - u.y0 > cap * 0.6;
      delta[a] += WEIGHT[u.kind] * (tall ? 0.3 : 1);
      delta[b] -= WEIGHT[u.kind] * (tall ? 0.3 : 1);
      if (VISIBLE.has(u.kind) && !(u.kind === 'box' && u.y1 - u.y0 > cap * 0.4)) cuts[a]++, cuts[b]--;
      edge[Math.min(H, Math.max(0, Math.round(u.y0)))] = 0;
      edge[Math.min(H, Math.max(0, Math.round(u.y1)))] = 0;
    }
    for (let y = 1; y <= H; y++) edge[y] = Math.min(edge[y], edge[y - 1] + 1);
    for (let y = H - 1; y >= 0; y--) edge[y] = Math.min(edge[y], edge[y + 1] + 1);

    this.cost = new Float64Array(H + 1);
    this.visible = new Uint8Array(H + 1);
    let c = 0;
    let n = 0;
    const room = 24 * px;
    for (let y = 0; y <= H; y++) {
      c += delta[y];
      n += cuts[y];
      // Leave some space around content, and prefer blank rows.
      this.cost[y] = c + 4 * Math.max(0, 1 - edge[y] / room) + (rows && y < H ? rows.busy[y] : 0);
      this.visible[y] = n > 0 ? 1 : 0;
    }

    // Sections lie between wide blank areas: break there when possible, and don't leave a scrap of one behind.
    this.soft = new Float32Array(H + 1);
    const blank = rows?.blank ?? [];
    const wide = blank.filter(([a, b]) => b - a >= 120 * px);
    if (wide.length) {
      const edges = [0, ...wide.flat(), H];
      for (let i = 0; i + 1 < edges.length; i += 2) {
        const [a, b] = [edges[i], edges[i + 1]];
        for (let y = a + 1; y < b; y++) this.soft[y] = 25 + (b - a > 440 * px && Math.min(y - a, b - y) < 220 * px ? 90 : 0);
      }
    }

    // Only blank areas that aren't inside something that belongs together may change size.
    const grow = new Uint8Array(H + 1);
    const shrink = new Float64Array(H + 1);
    if (o.mode === 'even') {
      const solid = kept.filter((u) => u.kind !== 'text' && u.kind !== 'pair' && u.kind !== 'para');
      for (const [a, b] of blank) {
        if (b - a < 40 * px || solid.some((u) => u.y0 < a && u.y1 > b)) continue;
        this.glue.push([a, b]);
        for (let y = a; y < b; y++) (grow[y] = 1), (shrink[y] = b - a > 70 * px ? 0.45 : 0);
      }
    }
    this.grow = new Float64Array(H + 2);
    this.shrink = new Float64Array(H + 2);
    for (let y = 0; y <= H; y++) {
      this.grow[y + 1] = this.grow[y] + grow[y];
      this.shrink[y + 1] = this.shrink[y] + shrink[y];
    }
  }

  private pageCost(a: number, b: number, last: boolean): number {
    const cap = this.capacity;
    const gap = cap - (b - a);
    if (gap < 0) {
      const room = this.shrink[b] - this.shrink[a];
      return -gap <= room + 1e-6 ? 50 * (gap / room) ** 2 : Infinity;
    }
    if (last) return b - a < cap * 0.1 ? 400 : b - a < cap * 0.2 ? 150 : b - a < cap * 0.3 ? 60 : 0;
    // A page with next to nothing on it is worse than most breaks.
    const f = (gap / cap) ** 2 + (b - a < cap * 0.2 ? 1.5 : 0);
    if (this.mode === 'fit') return 90 * f;
    const room = this.grow[b] - this.grow[a];
    return 60 * f + (gap <= room ? 40 * (gap / Math.max(1, room)) ** 2 : 40 + 700 * ((gap - room) / cap) ** 2);
  }

  /** Cheapest breaks strictly between two fixed rows. */
  private between(from: number, to: number): number[] {
    const cap = this.capacity;
    // One candidate per small step: the cheapest row in it, nearest the middle of the gap it lies in.
    const step = Math.max(1, Math.round(cap / 700));
    const at: number[] = [from];
    for (let y = from + 1; y < to; y += step) {
      let best = y;
      for (let r = y + 1; r < Math.min(to, y + step); r++) if (this.cost[r] + this.soft[r] < this.cost[best] + this.soft[best]) best = r;
      at.push(best);
    }
    at.push(to);
    const n = at.length - 1;
    const reach = this.mode === 'even' ? cap * 1.45 : cap;
    const best = new Float64Array(n + 1).fill(Infinity);
    const prev = new Int32Array(n + 1).fill(-1);
    best[0] = 0;
    for (let j = 1; j <= n; j++) {
      const y = at[j];
      const c = 30 + (j === n ? 0 : this.cost[y] + this.soft[y]);
      const last = j === n && to === this.total;
      for (let i = j - 1; i >= 0 && y - at[i] <= reach; i--) {
        if (best[i] === Infinity) continue;
        const v = best[i] + c + this.pageCost(at[i], y, last);
        if (v < best[j]) (best[j] = v), (prev[j] = i);
      }
    }
    const out: number[] = [];
    for (let j = prev[n]; j > 0; j = prev[j]) out.unshift(at[j]);
    return out;
  }

  /** All page breaks, keeping `fixed` ones where they are (plus extra breaks wherever a part wouldn't fit a page). */
  plan(fixed: number[] = []): number[] {
    const edges = [0, ...[...new Set(fixed)].filter((y) => y > 0 && y < this.total).sort((a, b) => a - b), this.total];
    const out: number[] = [];
    for (let i = 0; i + 1 < edges.length; i++) {
      const [a, b] = [edges[i], edges[i + 1]];
      // A part the user chose stays one page if it can; the rest, after the last fixed break, is planned.
      const planned = b === this.total ? b - a > this.capacity : b > this.maxBreak(a);
      if (planned) out.push(...this.between(a, b));
      if (b < this.total) out.push(b);
    }
    return out;
  }

  /** Lowest row at which a page starting at `start` can end. */
  maxBreak(start: number): number {
    if (this.mode === 'fit') return Math.min(this.total, start + this.maxPage);
    let y = Math.min(this.total, start + this.capacity);
    while (y < this.total && y + 1 - start - this.capacity <= this.shrink[y + 1] - this.shrink[start] + 1e-6) y++;
    return y;
  }

  /** Whether a break at this row goes through text, a picture or another visible thing. */
  cutsThrough(y: number): boolean {
    return y > 0 && y < this.total && this.visible[Math.round(y)] > 0;
  }

  /** The clear row nearest to where the user let go: close by in text, the edge of a picture from anywhere inside it. */
  snap(y: number, lo: number, hi: number): number {
    const px = this.o.scale;
    const from = Math.round(Math.min(hi, Math.max(lo, y)));
    const reach = this.cost[from] >= 100 ? this.capacity / 2 : 45 * px;
    let best = from;
    let score = Infinity;
    for (let t = Math.max(lo, Math.round(from - reach)); t <= Math.min(hi, from + reach); t++) {
      const s = this.cost[t] * 10 + Math.abs(t - from) / px;
      if (s < score) (score = s), (best = t);
    }
    return best;
  }

  /** Strips that make up a page showing rows [y0, y1), or null when it is shown as it is. */
  strips(y0: number, y1: number): PageStrip[] | null {
    const cap = this.capacity + (y0 > 0 ? this.overlap : 0);
    const gap = cap - (y1 - y0);
    if (this.mode !== 'even' || gap === 0 || (gap > 0 && y1 >= this.total)) return null;
    const parts = this.glue.map(([a, b]) => [Math.max(a, y0), Math.min(b, y1)] as Interval).filter(([a, b]) => b - a >= 12 * this.o.scale);
    const sum = parts.reduce((n, [a, b]) => n + (gap > 0 ? b - a : this.shrink[b] - this.shrink[a]), 0);
    if (!parts.length || sum <= 0) return null;
    // Blank areas grow to at most 2.6 times their size; more would look like something is missing.
    const total = gap > 0 ? Math.min(gap, Math.floor(sum * 1.6)) : gap;
    const out: PageStrip[] = [];
    let at = y0;
    let before = 0;
    let given = 0;
    for (const [a, b] of parts) {
      if (a > at) out.push({ y: at, h: a - at, out: a - at });
      before += gap > 0 ? b - a : this.shrink[b] - this.shrink[a];
      const share = Math.round((total * before) / sum);
      out.push({ y: a, h: b - a, out: Math.max(0, b - a + share - given) });
      given = share;
      at = b;
    }
    if (at < y1) out.push({ y: at, h: y1 - at, out: y1 - at });
    return out;
  }
}

/** Where source row `y` ends up on a page made of `strips`. */
export function mapRow(strips: PageStrip[], y: number): number {
  let top = 0;
  for (const s of strips) {
    if (y < s.y + s.h) return top + ((y - s.y) * s.out) / s.h;
    top += s.out;
  }
  return top;
}

/** Blank runs with the rows under annotations taken out, so a mark is never stretched. */
export function withoutMarks(blank: Interval[], marks: Interval[]): Interval[] {
  let out = blank;
  for (const [m0, m1] of marks) {
    out = out.flatMap(([a, b]): Interval[] => {
      if (m1 <= a || m0 >= b) return [[a, b]];
      return ([[a, Math.floor(m0)], [Math.ceil(m1), b]] as Interval[]).filter(([p, q]) => q > p);
    });
  }
  return out;
}
