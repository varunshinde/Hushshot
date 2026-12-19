import type { FrameBox, FrameInfo } from '../content/frames';
import type { ScrollState } from '../content';
import type { Rect } from '../lib/types';
import { getLang } from '../i18n/t';
import { callContent, injectContent, type PageTarget } from './content-call';
import type { CdpEngine } from './engines/cdp';

/**
 * Finds the frame whose content should be captured and a way to run the
 * capture script inside it. Frames from the page's own site are reached with
 * chrome.scripting. `activeTab` doesn't cover other sites, so their frames are
 * reached over the debugger connection Sharp mode already has to the tab.
 */

const MAX_DEPTH = 5;

export interface FramedPage {
  /** Where the capture script runs. */
  page: PageTarget;
  /** The pages around it, outermost first; each has its inner frame marked. */
  hosts: PageTarget[];
  label: string;
}

async function openScripted(tabId: number, token: string): Promise<PageTarget | null> {
  const found = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (t: string) => {
      try {
        return window.frameElement?.getAttribute('data-lc-frame') === t;
      } catch {
        return false; // from another site
      }
    },
    args: [token],
  });
  const frameId = found.find((r) => r.result)?.frameId;
  if (!frameId) return null;
  const page = { tabId, frameId };
  await injectContent(page);
  return page;
}

export async function findFramedPage(tabId: number, cdp: CdpEngine | null): Promise<{ framed: FramedPage | null; unreachable: string | null }> {
  let page: PageTarget = { tabId };
  const hosts: PageTarget[] = [];
  let label = '';
  let unreachable: string | null = null;
  let start = true;
  for (let tries = 0; hosts.length < MAX_DEPTH && tries < 12; tries++) {
    const info: FrameInfo | null = await callContent(page, 'findFrame', start);
    start = false;
    if (!info) break;
    let inner = page.cdp ? null : await openScripted(tabId, info.token).catch(() => null);
    if (!inner && cdp) inner = await cdp.openFrame(page, info.token).catch(() => null);
    if (!inner) unreachable ??= info.label;
    else {
      if (inner.cdp) await callContent(inner, 'useLang', getLang());
      if (info.picked || (await callContent(inner, 'hasScroll'))) {
        hosts.push(page);
        page = inner;
        label = info.label;
        start = true;
        continue;
      }
    }
    await callContent(page, 'rejectFrame');
  }
  // A frame that can't be opened only matters when nothing else was found to scroll.
  return { framed: hosts.length ? { page, hosts, label } : null, unreachable: hosts.length ? null : unreachable };
}

/** Keep what surrounds the frame out of the picture, and wait until the frame has its final size. */
export async function holdFrames({ page, hosts }: FramedPage, cdp: CdpEngine | null): Promise<{ refit: boolean }> {
  let refit = false;
  for (const host of hosts) await callContent(host, 'holdFrame');
  // A frame in another process hears about a new size or capture scale a little later than the page around it.
  const deadline = Date.now() + 2000;
  for (let i = 0; i < hosts.length; i++) {
    let last = '';
    let same = 0;
    for (;;) {
      const outer = await callContent(hosts[i], 'frameBox');
      const own = await callContent(hosts[i + 1] ?? page, 'ownViewport');
      if (!outer || Date.now() > deadline) break;
      if (Math.abs(outer.box.width - own.width) < 2 && Math.abs(outer.box.height - own.height) < 2 && Math.abs(outer.dpr - own.dpr) < 0.01) break;
      // Chrome sizes such a frame in screen pixels, so at another capture scale it is laid out too wide or narrow.
      const k = own.width / outer.box.width;
      const seen = `${own.width},${own.height}`;
      same = seen === last ? same + 1 : 0;
      last = seen;
      if (cdp && same >= 5 && Math.abs(own.height / outer.box.height / k - 1) < 0.02) {
        await cdp.fitFrames(k);
        refit = true;
        same = 0;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  return { refit };
}

export interface FramePlace {
  /** The frame's top-left in the tab's viewport (CSS px). */
  x: number;
  y: number;
  /** The part of the frame that is on screen, in the frame's own coordinates. */
  visible: Rect;
  /** The tab's own width and pixel ratio: a frame's can differ. */
  innerWidth: number;
  dpr: number;
}

/** Combine the boxes of nested frames, outermost first. */
export function placeFrame(boxes: FrameBox[]): FramePlace {
  let x = 0;
  let y = 0;
  let visible: Rect = { x: 0, y: 0, ...boxes[0].viewport };
  for (const { box } of boxes) {
    const left = Math.max(visible.x, box.x);
    const top = Math.max(visible.y, box.y);
    const right = Math.min(visible.x + visible.width, box.x + box.width);
    const bottom = Math.min(visible.y + visible.height, box.y + box.height);
    visible = { x: left - box.x, y: top - box.y, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    x += box.x;
    y += box.y;
  }
  return { x, y, visible, innerWidth: boxes[0].innerWidth, dpr: boxes[0].dpr };
}

/** A scroll state reported from inside a frame, as seen from the tab: only what is on screen, at its place there. */
export function stateInTab(st: ScrollState, f: FramePlace): ScrollState {
  const v = st.view;
  const left = Math.max(v.x, f.visible.x);
  const top = Math.max(v.y, f.visible.y);
  return {
    ...st,
    innerWidth: f.innerWidth,
    view: {
      x: left + f.x,
      y: top + f.y,
      width: Math.max(1, Math.min(v.x + v.width, f.visible.x + f.visible.width) - left),
      height: Math.max(1, Math.min(v.y + v.height, f.visible.y + f.visible.height) - top),
      offsetX: v.offsetX + left - v.x,
      offsetY: v.offsetY + top - v.y,
    },
  };
}
