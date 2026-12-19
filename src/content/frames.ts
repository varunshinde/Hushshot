import type { Rect } from '../lib/types';
import { deepElements, describe, documentOverflow, isFrame, scrollCandidates } from './scroller';

/**
 * Pages whose content scrolls inside a frame. The capture script runs inside
 * that frame as if it were the page; the pages around it only need to say
 * where the frame is and keep their own floating parts out of the picture.
 */

export const ATTR_FRAME = 'data-lc-frame';

export interface FrameInfo {
  token: string;
  label: string;
  /** Chosen by the user, so captured whether or not it scrolls. */
  picked: boolean;
}

/** The frame's content box in this page's viewport, plus this page's own visible viewport. */
export interface FrameBox {
  box: Rect;
  viewport: { width: number; height: number };
  innerWidth: number;
  dpr: number;
}

let rejected = new WeakSet<Element>();
let current: Element | null = null;
let undo: (() => void)[] = [];

const composedContains = (outer: Element, inner: Element): boolean => {
  for (let n: Node | null = inner; n; n = n instanceof ShadowRoot ? n.host : n.parentNode) if (n === outer) return true;
  return false;
};

/** A frame shown at another size than its own (CSS transform) can't be mapped pixel for pixel. */
const isScaled = (f: HTMLElement) => Math.abs(f.getBoundingClientRect().width / Math.max(1, f.offsetWidth) - 1) > 0.01;

/**
 * The frame to capture instead of this page, if any: the user's pick, or the
 * biggest scroll area when that is a frame. Marks it so the background can find it.
 */
export function findFrame(picked: Element | null | undefined, start: boolean): FrameInfo | null {
  if (start) rejected = new WeakSet();
  unmark();
  let frame: Element | null = null;
  if (picked !== undefined) frame = picked && isFrame(picked) && picked.isConnected && !rejected.has(picked) ? picked : null;
  else {
    const best = scrollCandidates((f) => !rejected.has(f) && !isScaled(f as HTMLElement))[0];
    frame = best && isFrame(best.el) ? best.el : null;
  }
  if (!frame) return null;
  current = frame;
  const token = Math.random().toString(36).slice(2);
  frame.setAttribute(ATTR_FRAME, token);
  return { token, label: describe(frame), picked: picked !== undefined };
}

/** The marked frame turned out not to scroll, or can't be reached: don't offer it again. */
export function rejectFrame() {
  if (current) rejected.add(current);
  unmark();
}

function unmark() {
  current?.removeAttribute(ATTR_FRAME);
  current = null;
}

function setStyle(el: Element, props: Record<string, string>) {
  const style = (el as HTMLElement).style;
  if (!style) return;
  const had = el.hasAttribute('style');
  const before = Object.keys(props).map((k) => [k, style.getPropertyValue(k), style.getPropertyPriority(k)] as const);
  for (const [k, v] of Object.entries(props)) style.setProperty(k, v, 'important');
  undo.push(() => {
    for (const [k, v, p] of before) v ? style.setProperty(k, v, p) : style.removeProperty(k);
    if (!had && !el.getAttribute('style')) el.removeAttribute('style');
  });
}

/** Bring the marked frame fully into view and hide whatever floats above it. */
export function holdFrame() {
  const f = current as HTMLElement | null;
  if (!f) return;
  // Put back every scroll position that bringing the frame into view may change.
  for (let n: Node | null = f.parentNode; n; n = n instanceof ShadowRoot ? n.host : n.parentNode) {
    if (!(n instanceof Element)) continue;
    const el = n;
    const { scrollLeft, scrollTop } = el;
    undo.push(() => el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: 'instant' }));
  }
  // A frame taller than the window would never show its last rows.
  if (f.offsetHeight > window.innerHeight) {
    const around = getComputedStyle(f).boxSizing === 'border-box' ? 0 : f.offsetHeight - (frameBox()?.box.height ?? f.offsetHeight);
    setStyle(f, { 'max-height': `${window.innerHeight - around}px`, 'min-height': '0' });
  }
  f.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const r = f.getBoundingClientRect();
  for (const el of deepElements(document)) {
    if (el === f || !/^(fixed|absolute|sticky)$/.test(getComputedStyle(el).position) || composedContains(el, f)) continue;
    const o = el.getBoundingClientRect();
    if (o.right > r.left && o.left < r.right && o.bottom > r.top && o.top < r.bottom) setStyle(el, { visibility: 'hidden', opacity: '0', transition: 'none' });
  }
}

export function frameBox(): FrameBox | null {
  const f = current as HTMLElement | null;
  if (!f?.isConnected) return null;
  const r = f.getBoundingClientRect();
  const s = getComputedStyle(f);
  const px = (v: string) => parseFloat(v) || 0;
  return {
    box: {
      x: r.left + f.clientLeft + px(s.paddingLeft),
      y: r.top + f.clientTop + px(s.paddingTop),
      width: f.clientWidth - px(s.paddingLeft) - px(s.paddingRight),
      height: f.clientHeight - px(s.paddingTop) - px(s.paddingBottom),
    },
    viewport: { width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight },
    innerWidth: window.innerWidth,
    dpr: window.devicePixelRatio,
  };
}

export function releaseFrame() {
  for (const f of undo.reverse()) f();
  undo = [];
  unmark();
}

/** This page's own size, to compare with the box the page around it gives it. */
export const ownViewport = () => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio });

/** Does anything in this frame scroll: its page, a panel, or possibly a frame further in? */
export function hasScroll(): boolean {
  return documentOverflow() > 4 || scrollCandidates(() => true).length > 0;
}

/** Size of a same-site frame's page, for the popup's estimate. Null when it can't be read. */
export function frameContentSize(f: Element): { width: number; height: number; view: number } | null {
  try {
    const d = (f as HTMLIFrameElement).contentDocument;
    const se = d?.scrollingElement ?? d?.documentElement;
    if (!d || !se) return null;
    return { width: se.clientWidth, height: Math.max(se.scrollHeight, d.body?.scrollHeight ?? 0), view: se.clientHeight };
  } catch {
    return null;
  }
}
