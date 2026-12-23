import type { Interval, LayoutUnit, Rect } from '../lib/types';
import { fixedElements, HIDE_ATTRS } from './prep';
import { shadowOf, type Scroller } from './scroller';

/**
 * DOM text layer: every visible word with its box, plus layout data for smart
 * splitting (text line boxes, images, controls) and the areas that need image
 * OCR (images, canvas, video, path-only SVG, cross-origin frames, plugins).
 * All coordinates are CSS px relative to the capture target's top-left.
 */

export interface CssWord {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
  line: number;
  block: number;
  tag?: string;
  /** The rest of a word that wrapped: the line its previous part is on. */
  cont?: number;
}

export interface TextRequest {
  /** Target rectangle in content coordinates. */
  target: Rect;
  /** Root scroll position while the first / last row of tiles was captured (for fixed elements). */
  firstScroll: { x: number; y: number };
  lastScroll: { x: number; y: number };
}

export interface TextResult {
  words: CssWord[];
  forbidden: Interval[];
  /** Pictures, code blocks, boxes and table rows, for PDF page breaks. */
  units: LayoutUnit[];
  ocrRegions: Rect[];
  domTextChars: number;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'OPTION', 'TITLE']);
const BLOCK_DISPLAY = /^(block|list-item|flex|grid|table|table-cell|table-row|table-caption|flow-root)/;
const ATOMIC = 'img,video,canvas,svg,iframe,embed,object,input,select,textarea,button,picture,math';
const OCR_SELECTOR = 'img,canvas,video,svg,iframe,embed,object';
const BLOCK_TAGS = /^(h[1-6]|li|pre|blockquote|td|th|p|figcaption|dt|dd|caption)$/;

const PICTURE = 'img,video,canvas,svg,iframe,embed,object';
/** Code, table rows, captioned figures and quotes: their content belongs together on one PDF page. */
const TOGETHER = 'pre,tr,[role="row"],figure,blockquote';
const CLEAR = /^(transparent|rgba\(.*, 0\))$/;

/** One of several alike items with a picture and text, such as a product in a shop or a post in a list. */
function isCard(el: Element): boolean {
  const alike = (o: Element | null) => !!o && o.tagName === el.tagName && o.className === el.className;
  if (!el.matches('article,li') && !(el.classList.length && (alike(el.nextElementSibling) || alike(el.previousElementSibling)))) return false;
  return !!el.querySelector('img,picture,video,canvas,svg') && /\S/.test(el.textContent ?? '');
}

/** Whether an element is drawn as a box of its own: bordered on all sides, or filled differently from what's behind it. */
function isPanel(el: Element, cs: CSSStyleDeclaration): boolean {
  if (cs.display === 'inline' || cs.display === 'contents' || cs.display === 'none' || el.tagName === 'TR' || el.tagName === 'TD' || el.tagName === 'TH') return false;
  const bordered = (['Top', 'Right', 'Bottom', 'Left'] as const).every(
    (s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' && !CLEAR.test(cs[`border${s}Color`]),
  );
  if (bordered) return true;
  if (CLEAR.test(cs.backgroundColor)) return false;
  let behind = el.parentElement;
  while (behind && CLEAR.test(getComputedStyle(behind).backgroundColor)) behind = behind.parentElement;
  return (behind ? getComputedStyle(behind).backgroundColor : 'rgb(255, 255, 255)') !== cs.backgroundColor;
}

export function collectText(sc: Scroller, req: TextRequest): TextResult {
  const { target } = req;
  const fixed = fixedElements();
  const topSet = new Set(fixed.top);
  const bottomSet = new Set(fixed.bottom);
  const win = sc.window();
  const cur = sc.scroll();

  const blockIds = new Map<Element, number>();
  const blockTag = new Map<number, string | undefined>();
  const visCache = new Map<Element, boolean>();
  const clipCache = new Map<Element, DOMRect | null>();
  const fixedOf = new Map<Element, 'top' | 'bottom' | null>();
  let nextBlock = 1;
  let nextLine = 1;

  const fixedKind = (el: Element): 'top' | 'bottom' | null => {
    if (fixedOf.has(el)) return fixedOf.get(el)!;
    let k: 'top' | 'bottom' | null = null;
    if (topSet.has(el)) k = 'top';
    else if (bottomSet.has(el)) k = 'bottom';
    else if (el.parentElement) k = fixedKind(el.parentElement);
    fixedOf.set(el, k);
    return k;
  };

  const visible = (el: Element): boolean => {
    const c = visCache.get(el);
    if (c !== undefined) return c;
    let v = true;
    if (el.closest(`[${HIDE_ATTRS.always}]`)) v = false;
    else if (typeof (el as HTMLElement).checkVisibility === 'function') {
      v = (el as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false });
    } else v = getComputedStyle(el).visibility !== 'hidden';
    visCache.set(el, v);
    return v;
  };

  // Intersection of the boxes of ancestors that clip overflow (client coordinates).
  const clipRect = (el: Element | null): DOMRect | null => {
    if (!el || el === sc.el || el === document.documentElement || el === document.body) return null;
    if (clipCache.has(el)) return clipCache.get(el)!;
    const parentClip = clipRect(el.parentElement);
    let rect = parentClip;
    const s = getComputedStyle(el);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const r = el.getBoundingClientRect();
      if (!rect) rect = r;
      else {
        const x = Math.max(rect.left, r.left);
        const y = Math.max(rect.top, r.top);
        rect = new DOMRect(x, y, Math.max(0, Math.min(rect.right, r.right) - x), Math.max(0, Math.min(rect.bottom, r.bottom) - y));
      }
    }
    clipCache.set(el, rect);
    return rect;
  };

  const blockOf = (el: Element): number => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const existing = blockIds.get(e);
      if (existing) return existing;
      if (e === sc.el || e === document.body || BLOCK_DISPLAY.test(getComputedStyle(e).display)) {
        const id = nextBlock++;
        blockIds.set(e, id);
        const tagged = e.closest('h1,h2,h3,h4,h5,h6,li,pre,blockquote,td,th');
        const tag = tagged ? tagged.tagName.toLowerCase() : e.tagName.toLowerCase();
        blockTag.set(id, BLOCK_TAGS.test(tag) ? tag : undefined);
        return id;
      }
    }
    return 0;
  };

  /** Client rect -> target-relative content coordinates, accounting for fixed elements. */
  const toTarget = (r: { left: number; top: number }, el: Element, ox: number, oy: number) => {
    const kind = fixedKind(el);
    const sc0 = kind === 'top' ? req.firstScroll : kind === 'bottom' ? req.lastScroll : cur;
    const cx = r.left + ox - win.x + win.offsetX + sc0.x;
    const cy = r.top + oy - win.y + win.offsetY + sc0.y;
    // Non-fixed content is independent of scroll: use the live mapping.
    if (!kind) {
      const p = sc.toContent(r.left + ox, r.top + oy);
      return { x: p.x - target.x, y: p.y - target.y };
    }
    return { x: cx - target.x, y: cy - target.y };
  };

  const words: CssWord[] = [];
  const forbidden: Interval[] = [];
  const units: LayoutUnit[] = [];
  const ocrRegions: Rect[] = [];
  /** The element each entry of `words` came from. */
  const wordEls: Element[] = [];
  let domTextChars = 0;
  const range = document.createRange();
  let prev: { block: number; top: number; right: number; h: number; line: number } | null = null;

  /** Record something a page break shouldn't cut, as far as it shows on the page. */
  const addUnit = (kind: LayoutUnit['kind'], el: Element, r: DOMRect, ox: number, oy: number, frameClip: DOMRect | null) => {
    let { left, top, right, bottom } = r;
    for (const c of [clipRect(el.parentElement), frameClip]) {
      if (!c) continue;
      left = Math.max(left, c.left);
      top = Math.max(top, c.top);
      right = Math.min(right, c.right);
      bottom = Math.min(bottom, c.bottom);
    }
    if (right - left < 8 || bottom - top < 8) return null;
    const p = toTarget({ left, top }, el, ox, oy);
    const box = clampRect({ x: p.x, y: p.y, width: right - left, height: bottom - top }, target);
    if (box.width < 8 || box.height < 8) return null;
    units.push({ kind, ...box });
    return box;
  };

  /** A backdrop: a picture behind text that isn't part of it, across the page or marked as decoration. */
  const isBackdrop = (el: Element, r: DOMRect, ox: number, oy: number) => {
    const wide = r.width >= target.width * 0.9;
    if (!wide && !el.closest('[aria-hidden="true"]') && getComputedStyle(el).pointerEvents !== 'none') return false;
    const p = toTarget(r, el, ox, oy);
    const holder = el.closest('figure') ?? el;
    return words.some((w, i) => {
      const cx = w.x + w.w / 2;
      const cy = w.y + w.h / 2;
      return cx > p.x && cx < p.x + r.width && cy > p.y && cy < p.y + r.height && !holder.contains(wordEls[i]);
    });
  };

  const collectUnits = (root: Node, ox: number, oy: number, frameClip: DOMRect | null) => {
    const find = (selector: string) => (root as ParentNode).querySelectorAll(selector);
    const usable = (el: Element) => visible(el) && !fixedKind(el);
    for (const el of find(PICTURE)) {
      if (el.tagName.toLowerCase() === 'svg' && el.parentElement?.closest('svg')) continue;
      const r = el.getBoundingClientRect();
      if (r.height >= 40 && r.width * r.height >= 9000 && usable(el) && !isBackdrop(el, r, ox, oy)) addUnit('picture', el, r, ox, oy, frameClip);
    }
    for (const el of find(TOGETHER)) {
      const r = el.getBoundingClientRect();
      if (r.height < 20 || !usable(el)) continue;
      const row = el.matches('tr,[role="row"]');
      addUnit(row ? 'row' : el.tagName === 'PRE' ? 'code' : 'group', el, r, ox, oy, frameClip);
      // A table's heading row goes with the row after it.
      if (row && el.querySelector('th,[role="columnheader"]')) {
        const next = el.nextElementSibling ?? el.parentElement?.nextElementSibling?.querySelector('tr,[role="row"]');
        const n = next?.getBoundingClientRect();
        if (n && n.height > 0 && n.top >= r.top) addUnit('row', el, new DOMRect(r.left, r.top, r.width, n.bottom - r.top), ox, oy, frameClip);
      }
    }
    for (const el of find('*')) {
      const shadow = shadowOf(el);
      if (shadow) collectUnits(shadow, ox, oy, frameClip);
      const r = el.getBoundingClientRect();
      if (r.height < 50) continue;
      if (isCard(el) && r.height <= 900 && r.width <= target.width * 0.95 && usable(el)) addUnit('group', el, r, ox, oy, frameClip);
      if (r.width >= 150 && r.width <= target.width * 0.95 && isPanel(el, getComputedStyle(el)) && usable(el)) addUnit('box', el, r, ox, oy, frameClip);
    }
  };

  /**
   * A word that wraps (Chinese, which has no spaces, or a long address): the part on each line with its own box.
   * Null when it can't be split that way, such as vertical text.
   */
  const wrappedLines = (range: Range, node: Text, start: number, word: string, rects: DOMRectList): { t: string; r: DOMRect }[] | null => {
    const out: { t: string; r: DOMRect }[] = [];
    let at = start;
    for (const ch of word) {
      range.setStart(node, at);
      range.setEnd(node, (at += ch.length));
      const r = range.getBoundingClientRect();
      const last = out[out.length - 1];
      if (last && (r.width === 0 || Math.abs(r.top - last.r.top) < last.r.height * 0.5)) {
        last.t += ch;
        if (r.width === 0) continue;
        const left = Math.min(last.r.left, r.left);
        const top = Math.min(last.r.top, r.top);
        last.r = new DOMRect(left, top, Math.max(last.r.right, r.right) - left, Math.max(last.r.bottom, r.bottom) - top);
      } else {
        out.push({ t: ch, r });
        if (out.length > rects.length * 2) return null;
      }
    }
    return out;
  };

  const walkDoc = (doc: Document, root: Node, ox: number, oy: number, frameClip: DOMRect | null) => {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const p = n.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName) || !n.nodeValue || !/\S/.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const el = node.parentElement!;
      if (!visible(el)) continue;
      const clip = clipRect(el);
      const block = blockOf(el);
      const text = node.nodeValue!;
      for (const m of text.matchAll(/\S+/g)) {
        range.setStart(node, m.index!);
        range.setEnd(node, m.index! + m[0].length);
        const rects = range.getClientRects();
        if (!rects.length) continue;
        let pieces: { t: string; r: DOMRect }[] = [{ t: m[0], r: rects[0] }];
        if (rects.length > 1) {
          const b = range.getBoundingClientRect();
          if (b.height <= rects[0].height * 1.5) pieces[0].r = b; // pieces on one line (e.g. ligatures, spans)
          else pieces = wrappedLines(range, node, m.index!, m[0], rects) ?? pieces;
        }
        /** The line the previous piece of this word was put on. */
        let before: number | undefined;
        for (const { t, r } of pieces) {
          const after = before;
          before = undefined;
          if (r.width < 0.5 || r.height < 0.5) continue;
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (clip && (cx < clip.left || cx > clip.right || cy < clip.top || cy > clip.bottom)) continue;
          if (frameClip && (cx < frameClip.left || cx > frameClip.right || cy < frameClip.top || cy > frameClip.bottom)) continue;
          const p = toTarget(r, el, ox, oy);
          const mx = p.x + r.width / 2;
          const my = p.y + r.height / 2;
          if (mx < 0 || my < 0 || mx > target.width || my > target.height) continue;
          const sameLine = prev && prev.block === block && Math.abs(prev.top - p.y) < Math.max(prev.h, r.height) * 0.5 && p.x >= prev.right - 2;
          const line = sameLine ? prev!.line : nextLine++;
          words.push({ t, x: p.x, y: p.y, w: r.width, h: r.height, line, block, tag: blockTag.get(block), ...(after !== undefined && after !== line && { cont: after }) });
          before = line;
          wordEls.push(el);
          prev = { block, top: p.y, right: p.x + r.width, h: r.height, line };
          domTextChars += t.length;
          forbidden.push([p.y, p.y + r.height]);
        }
      }
    }

    for (const el of (root as ParentNode).querySelectorAll(ATOMIC)) {
      if (el.tagName.toLowerCase() === 'svg' && el.parentElement?.closest('svg')) continue;
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const p = toTarget(r, el, ox, oy);
      if (p.y + r.height < 0 || p.y > target.height || p.x + r.width < 0 || p.x > target.width) continue;
      forbidden.push([p.y, p.y + r.height]);
      if (!el.matches(OCR_SELECTOR) || fixedKind(el)) continue;
      if (r.width < 40 || r.height < 16 || r.width * r.height < 2400) continue;
      if (el.tagName.toLowerCase() === 'svg' && el.querySelector('text')) continue;
      if (el.tagName.toLowerCase() === 'iframe') {
        let sameOrigin = false;
        try {
          sameOrigin = !!(el as HTMLIFrameElement).contentDocument;
        } catch {
          sameOrigin = false;
        }
        if (sameOrigin) continue; // walked as DOM text below
      }
      ocrRegions.push(clampRect({ x: p.x, y: p.y, width: r.width, height: r.height }, target));
    }

    try {
      collectUnits(root, ox, oy, frameClip);
    } catch (e) {
      // Only PDF page breaks use these; the capture is fine without them.
      console.warn('Hushshot: page layout', e);
    }

    // Elements with background images (banners with text baked in).
    for (const el of (root as ParentNode).querySelectorAll('*')) {
      const bg = getComputedStyle(el).backgroundImage;
      if (!bg || bg === 'none' || !bg.includes('url(')) continue;
      if (!visible(el) || fixedKind(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 24 || r.width * r.height < 6000) continue;
      const p = toTarget(r, el, ox, oy);
      if (p.y + r.height < 0 || p.y > target.height) continue;
      ocrRegions.push(clampRect({ x: p.x, y: p.y, width: r.width, height: r.height }, target));
    }

    // Same-origin iframes: walk their documents with the frame's offset.
    for (const f of (root as ParentNode).querySelectorAll('iframe')) {
      let d: Document | null = null;
      try {
        d = (f as HTMLIFrameElement).contentDocument;
      } catch {
        d = null;
      }
      if (!d?.body || !visible(f)) continue;
      const fr = f.getBoundingClientRect();
      const fx = fr.left + (f as HTMLElement).clientLeft;
      const fy = fr.top + (f as HTMLElement).clientTop;
      const fclip = new DOMRect(0, 0, (f as HTMLElement).clientWidth, (f as HTMLElement).clientHeight);
      walkDoc(d, d.body, ox + fx, oy + fy, fclip);
    }
  };

  walkDoc(document, sc.kind === 'element' ? sc.el : document.body ?? document.documentElement, 0, 0, null);
  return { words, forbidden, units, ocrRegions: ocrRegions.filter((r) => r.width > 8 && r.height > 8), domTextChars };
}

function clampRect(r: Rect, target: Rect): Rect {
  const x = Math.max(0, r.x);
  const y = Math.max(0, r.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(target.width, r.x + r.width) - x),
    height: Math.max(0, Math.min(target.height, r.y + r.height) - y),
  };
}
