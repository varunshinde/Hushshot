/**
 * Uniform access to the thing being scrolled: the document, or an inner
 * scroll container (Gmail, Notion, Slack-style app layouts).
 */

export interface ViewportWindow {
  /** The visible window onto the content, in viewport (client) coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Content coordinate shown at the window's top-left = scroll + offset. */
  offsetX: number;
  offsetY: number;
}

export interface Scroller {
  kind: 'document' | 'element';
  el: Element;
  label: string;
  scroll(): { x: number; y: number };
  scrollTo(x: number, y: number): void;
  window(): ViewportWindow;
  contentSize(): { width: number; height: number };
  /** Convert a client-coordinate point to content coordinates. */
  toContent(cx: number, cy: number): { x: number; y: number };
}

export function describe(el: Element): string {
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
  return `${el.tagName.toLowerCase()}${id}${cls}`;
}

export function documentScroller(): Scroller {
  const se = (document.scrollingElement ?? document.documentElement) as HTMLElement;
  return {
    kind: 'document',
    el: se,
    label: 'page',
    scroll: () => ({ x: window.scrollX, y: window.scrollY }),
    scrollTo: (x, y) => window.scrollTo({ left: x, top: y, behavior: 'instant' }),
    window: () => ({
      x: 0,
      y: 0,
      width: document.documentElement.clientWidth || window.innerWidth,
      height: document.documentElement.clientHeight || window.innerHeight,
      offsetX: 0,
      offsetY: 0,
    }),
    contentSize: () => ({
      width: Math.max(se.scrollWidth, document.body?.scrollWidth ?? 0),
      height: Math.max(se.scrollHeight, document.body?.scrollHeight ?? 0),
    }),
    toContent: (cx, cy) => ({ x: cx + window.scrollX, y: cy + window.scrollY }),
  };
}

export function elementScroller(el: Element): Scroller {
  const e = el as HTMLElement;
  const win = (): ViewportWindow => {
    const r = e.getBoundingClientRect();
    const left = r.left + e.clientLeft;
    const top = r.top + e.clientTop;
    // Clamp to the browser viewport; the hidden part shifts the content offset.
    const x = Math.max(0, left);
    const y = Math.max(0, top);
    const right = Math.min(document.documentElement.clientWidth, left + e.clientWidth);
    const bottom = Math.min(document.documentElement.clientHeight, top + e.clientHeight);
    return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y), offsetX: x - left, offsetY: y - top };
  };
  return {
    kind: 'element',
    el,
    label: describe(el),
    scroll: () => ({ x: e.scrollLeft, y: e.scrollTop }),
    scrollTo: (x, y) => e.scrollTo({ left: x, top: y, behavior: 'instant' }),
    window: win,
    contentSize: () => ({ width: e.scrollWidth, height: e.scrollHeight }),
    toContent: (cx, cy) => {
      const r = e.getBoundingClientRect();
      return { x: cx - r.left - e.clientLeft + e.scrollLeft, y: cy - r.top - e.clientTop + e.scrollTop };
    },
  };
}

export function isScrollable(el: Element): boolean {
  const e = el as HTMLElement;
  if (e.scrollHeight <= e.clientHeight + 4 && e.scrollWidth <= e.clientWidth + 4) return false;
  const s = getComputedStyle(e);
  return /(auto|scroll|overlay)/.test(s.overflowY + s.overflowX);
}

/** An element's shadow tree, including closed ones where Chrome lets extensions see them. */
export function shadowOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  if (!el.localName.includes('-')) return null;
  try {
    return (typeof chrome !== 'undefined' && chrome.dom?.openOrClosedShadowRoot(el as HTMLElement)) || null;
  } catch {
    return null;
  }
}

/** Every element below `root`, including those inside web components. */
export function* deepElements(root: ParentNode): Generator<Element> {
  for (const el of root.querySelectorAll('*')) {
    yield el;
    const shadow = shadowOf(el);
    if (shadow) yield* deepElements(shadow);
  }
}

export const isFrame = (el: Element): boolean => el.localName === 'iframe' || el.localName === 'frame';

/** How far the page itself scrolls (CSS px); 0 when it doesn't. */
export function documentOverflow(): number {
  const se = document.scrollingElement ?? document.documentElement;
  const s = getComputedStyle(document.documentElement);
  const b = document.body ? getComputedStyle(document.body) : s;
  if (/hidden|clip/.test(s.overflowY) && /hidden|clip/.test(b.overflowY)) return 0;
  return Math.max(0, se.scrollHeight - window.innerHeight);
}

/** How much of the window an element covers (CSS px²). */
export function visibleArea(el: Element): number {
  const r = el.getBoundingClientRect();
  const w = Math.max(0, Math.min(window.innerWidth, r.right) - Math.max(0, r.left));
  const h = Math.max(0, Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top));
  return w * h;
}

/**
 * Scroll areas worth capturing instead of the page, biggest first: panels that
 * scroll, and frames accepted by `frameOk` (whether those scroll is only known
 * from inside). Empty when the page itself is what scrolls.
 */
export function scrollCandidates(frameOk?: (f: Element) => boolean): { el: Element; area: number }[] {
  const own = documentOverflow();
  const vpArea = window.innerWidth * window.innerHeight;
  // A page that scrolls just a little (a footer, a few stray pixels) around one
  // big scroll area is really an app layout: the area holds the content.
  const ownScrolls = own > 4;
  if (ownScrolls && own > window.innerHeight * 0.25) return [];
  const minArea = vpArea * (ownScrolls ? 0.6 : 0.25);
  const out: { el: Element; area: number }[] = [];
  for (const el of deepElements(document)) {
    if (el === document.documentElement || el === document.head) continue;
    const e = el as HTMLElement;
    if (isFrame(el)) {
      if (!frameOk || e.clientHeight < 100) continue;
    } else {
      const hidden = e.scrollHeight - e.clientHeight;
      if (hidden <= Math.max(20, own * 2) || e.clientHeight < 100) continue;
      if (!/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY)) continue;
      // The body's overflow belongs to the window unless <html> sets its own.
      if (el === document.body && getComputedStyle(document.documentElement).overflowY === 'visible') continue;
    }
    const area = visibleArea(el);
    if (area < minArea) continue;
    if (isFrame(el) && getComputedStyle(el).visibility === 'hidden') continue;
    out.push({ el, area });
  }
  return out.sort((a, b) => b.area - a.area);
}

const parentOf = (el: Element): Element | null => {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};

/** Nearest scrollable ancestor (or null for the document). */
export function scrollableAncestor(el: Element | null): Element | null {
  for (let e = el; e && e !== document.body && e !== document.documentElement; e = parentOf(e)) {
    if (isScrollable(e)) return e;
  }
  return null;
}

/** The innermost element at a point, looking inside web components. */
export function deepElementFromPoint(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  for (;;) {
    const inner = el && shadowOf(el)?.elementFromPoint(x, y);
    if (!inner || inner === el) return el;
    el = inner;
  }
}

export const nextFrame = () =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, 120);
    requestAnimationFrame(() => requestAnimationFrame(() => (clearTimeout(t), resolve())));
  });

/** One animation frame, or a short wait when the tab isn't being painted. */
export const frame = () =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, 60);
    requestAnimationFrame(() => (clearTimeout(t), resolve()));
  });

const GLIDE_MS = 60;

/** Scroll to the next tile with a short glide; longer trips (to a selection, or sideways) go straight there. */
export async function glideTo(sc: Scroller, x: number, y: number): Promise<void> {
  const from = sc.scroll();
  const dist = y - from.y;
  if (Math.abs(dist) > 8 && Math.abs(dist) <= sc.window().height * 1.5 && Math.abs(x - from.x) < 1) {
    const start = performance.now();
    for (;;) {
      await frame();
      const p = (performance.now() - start) / GLIDE_MS;
      if (p >= 1) break;
      sc.scrollTo(x, from.y + dist * p * (2 - p));
    }
  }
  // Always finish on the exact position the tile plan asked for.
  sc.scrollTo(x, y);
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
