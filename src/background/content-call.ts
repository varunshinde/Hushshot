import type { ContentApi } from '../content';
import type { CdpFrame } from './engines/cdp';
import { isRestrictedError, RESTRICTED_MESSAGE } from '../lib/capture/restricted';
import { tc } from '../i18n/core';

export class CaptureError extends Error {
  constructor(message: string, readonly code: string = 'error') {
    super(message);
  }
}

/** Where the capture script runs: the tab's page, or a frame in it. */
export interface PageTarget {
  tabId: number;
  frameId?: number;
  /** Set for frames chrome.scripting can't reach: runs an expression in the frame's isolated world. */
  cdp?: CdpFrame;
}

const scriptTarget = (p: PageTarget) => ({ tabId: p.tabId, ...(p.frameId && { frameIds: [p.frameId] }) });

/** Inject the capture script (idempotent; it installs one global API). */
export async function injectContent(page: PageTarget): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: scriptTarget(page), files: ['/capture.js'] });
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    if (isRestrictedError(msg)) throw new CaptureError(RESTRICTED_MESSAGE(), 'restricted');
    throw new CaptureError(`Couldn't access this page: ${msg}`, 'inject');
  }
}

type Fn = (...args: never[]) => unknown;
type Method = { [K in keyof ContentApi]: ContentApi[K] extends Fn ? K : never }[keyof ContentApi];

type CallResult = { ok: boolean; value?: unknown; error?: string };

async function callApi(m: string, a: unknown[]): Promise<CallResult> {
  const api = (globalThis as unknown as { __localCapture?: Record<string, (...x: unknown[]) => unknown> }).__localCapture;
  if (!api) return { ok: false, error: 'Capture script not loaded' };
  try {
    return { ok: true, value: await api[m](...a) };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** Call a content-API method in the page's isolated world and return its (awaited) result. */
export async function callContent<M extends Method>(
  page: PageTarget,
  method: M,
  ...args: Parameters<ContentApi[M]>
): Promise<Awaited<ReturnType<ContentApi[M]>>> {
  let r: CallResult | undefined;
  if (page.cdp) r = await page.cdp.evaluate<CallResult>(`(${callApi})(${JSON.stringify(method)}, ${JSON.stringify(args)})`);
  else {
    const [res] = await chrome.scripting.executeScript({ target: scriptTarget(page), func: callApi, args: [method, args as unknown[]] });
    r = res?.result as CallResult | undefined;
  }
  if (!r) throw new CaptureError(tc('bg.noPageResult'), 'page');
  if (!r.ok) throw new CaptureError(r.error ?? 'Page script failed', 'page');
  return r.value as Awaited<ReturnType<ContentApi[M]>>;
}
