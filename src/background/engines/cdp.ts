import type { Settings } from '../../lib/settings';
import type { PageTarget } from '../content-call';
import { base64ToBytes, pngSize, type CaptureEngine, type Shot, type ShotRequest } from './types';
import { tc } from '../../i18n/core';

/** An isolated world, separate from the page's own scripts, in one frame of the tab. */
export interface CdpFrame {
  /** Set when the frame runs in another process than the page around it. */
  sessionId?: string;
  contextId: number;
  evaluate<T>(expression: string): Promise<T>;
}

/** Runs in the surrounding page: the marked frame, also when it's inside a web component. */
function markedFrame(token: string): Element | null {
  const find = (root: ParentNode): Element | null => {
    const hit = root.querySelector(`[data-lc-frame="${token}"]`);
    if (hit) return hit;
    for (const el of root.querySelectorAll('*')) {
      const inner = el.shadowRoot && find(el.shadowRoot);
      if (inner) return inner;
    }
    return null;
  };
  return find(document);
}

/**
 * Engine A: Chrome DevTools Protocol. Re-rasterises the page at a configurable
 * device scale factor (real high-resolution text, not upscaling) and captures
 * PNG tiles. Metrics are always restored and the debugger detached in end().
 */
export class CdpEngine implements CaptureEngine {
  readonly kind = 'cdp' as const;
  private target: chrome.debugger.Debuggee | null = null;
  private detachedExternally = false;
  /** The tab's browser zoom: CDP sizes are in unzoomed pixels, the page's own are not. */
  private zoom = 1;
  private metrics = { width: 0, height: 0, deviceScaleFactor: 1, mobile: false };

  /** The display's own pixel ratio. */
  private screen = 1;

  /**
   * Frames that run in their own process keep their size in screen pixels, so
   * at another capture scale they'd be laid out `k` times too wide. Capture at
   * the scale where they fit, which is the display's own.
   */
  async fitFrames(k: number): Promise<void> {
    const fit = this.metrics.deviceScaleFactor * k;
    // `k` comes from whole CSS pixels; a scale that is slightly off would shift every tile.
    this.metrics.deviceScaleFactor = Math.abs(fit / this.screen - 1) < 0.02 ? this.screen : Math.round(fit * 20) / 20;
    await this.send('Emulation.setDeviceMetricsOverride', this.metrics);
  }

  private onDetach = (source: chrome.debugger.Debuggee) => {
    if (source.tabId === this.target?.tabId) this.detachedExternally = true;
  };

  get wasDetached() {
    return this.detachedExternally;
  }

  async send<T = unknown>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T> {
    if (!this.target) throw new Error('Debugger not attached');
    if (this.detachedExternally) throw new Error(tc('bg.debuggerDetached'));
    return (await chrome.debugger.sendCommand(sessionId ? { ...this.target, sessionId } : this.target, method, params)) as T;
  }

  /** Debugger sessions of frames that run in their own process, by frame id. */
  private frameSessions = new Map<string, string>();
  private onEvent = (source: chrome.debugger.DebuggerSession, method: string, params?: object) => {
    if (source.tabId !== this.target?.tabId || method !== 'Target.attachedToTarget') return;
    const p = params as { sessionId: string; targetInfo: { targetId: string } };
    this.frameSessions.set(p.targetInfo.targetId, p.sessionId);
  };

  private async world(frameId: string, sessionId?: string): Promise<CdpFrame> {
    const { executionContextId: contextId } = await this.send<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId, worldName: 'hushshot' }, sessionId);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };
    return { sessionId, contextId, evaluate };
  }

  /** Load the capture script into a frame that chrome.scripting can't reach. Null if there's no such frame. */
  async openFrame(host: PageTarget, token: string): Promise<PageTarget | null> {
    let outer = host.cdp;
    if (!outer) {
      if (host.frameId) return null;
      const { frameTree } = await this.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
      outer = await this.world(frameTree.frame.id);
    }
    const { sessionId, contextId } = outer;
    const { result } = await this.send<{ result: { objectId?: string } }>('Runtime.evaluate', { expression: `(${markedFrame})(${JSON.stringify(token)})`, contextId }, sessionId);
    if (!result.objectId) return null;
    const { node } = await this.send<{ node: { frameId?: string } }>('DOM.describeNode', { objectId: result.objectId }, sessionId);
    if (!node.frameId) return null;
    // Frames in another process get a debugger session of their own (Chrome 125 or newer).
    if (!chrome.debugger.onEvent.hasListener(this.onEvent)) chrome.debugger.onEvent.addListener(this.onEvent);
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }] }, sessionId);
    const cdp = await this.world(node.frameId, this.frameSessions.get(node.frameId) ?? sessionId);
    // The packaged script, read from the extension itself (nothing is requested from the network).
    await cdp.evaluate<void>(`${await (await fetch(chrome.runtime.getURL('/capture.js'))).text()}\n;undefined`);
    return { tabId: host.tabId, cdp };
  }

  async attach(tabId: number): Promise<void> {
    this.target = { tabId };
    chrome.debugger.onDetach.addListener(this.onDetach);
    await chrome.debugger.attach(this.target, '1.3');
  }

  async begin(tabId: number, _windowId: number, settings: Settings): Promise<void> {
    await this.attach(tabId);
    // Keep the current viewport size (including any existing emulation, e.g.
    // DevTools device mode); only the device scale factor changes.
    this.zoom = (await chrome.tabs.getZoom(tabId).catch(() => 1)) || 1;
    const [width, height, dpr] = await this.viewport();
    this.screen = Math.round((dpr / this.zoom) * 1000) / 1000;
    // Chrome rounds a zoomed page's size down, so round back up (less a hair for float error).
    const unzoomed = (css: number) => Math.ceil(css * this.zoom - 0.001);
    this.metrics = { width: unzoomed(width), height: unzoomed(height), deviceScaleFactor: settings.quality, mobile: false };
    await this.send('Emulation.setDeviceMetricsOverride', this.metrics);
    if (settings.colorScheme !== 'asis') {
      await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: settings.colorScheme }] });
    }
    // Let the infobar appear and the page re-layout at the new scale.
    await new Promise((r) => setTimeout(r, 250));
  }

  private async viewport(): Promise<[number, number, number]> {
    const { result } = await this.send<{ result: { value: [number, number, number] } }>('Runtime.evaluate', {
      expression: '[innerWidth, innerHeight, devicePixelRatio]',
      returnByValue: true,
    });
    return result.value;
  }

  async shoot(req: ShotRequest): Promise<Shot> {
    const z = this.zoom;
    const c = req.docClip;
    // Only the beyond-the-viewport strategy needs a clip; a tile is the plain viewport.
    const res = await this.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      ...(c && { clip: { x: c.x * z, y: c.y * z, width: c.width * z, height: c.height * z, scale: 1 }, captureBeyondViewport: true }),
    });
    const bytes = base64ToBytes(res.data);
    return { bytes, ...pngSize(bytes), originX: c ? 0 : req.view.x, originY: c ? 0 : req.view.y };
  }

  async printToPdf(): Promise<Uint8Array> {
    const res = await this.send<{ data: string }>('Page.printToPDF', {
      printBackground: true,
      preferCSSPageSize: true,
      generateDocumentOutline: true,
      generateTaggedPDF: true,
    });
    return base64ToBytes(res.data);
  }

  async end(): Promise<void> {
    const t = this.target;
    this.target = null;
    chrome.debugger.onDetach.removeListener(this.onDetach);
    chrome.debugger.onEvent.removeListener(this.onEvent);
    this.frameSessions.clear();
    if (!t || this.detachedExternally) return;
    for (const [method, params] of [
      ['Emulation.clearDeviceMetricsOverride', {}],
      ['Emulation.setEmulatedMedia', { features: [] }],
    ] as const) {
      try {
        await chrome.debugger.sendCommand(t, method, params);
      } catch {
        /* tab closed or already detached */
      }
    }
    try {
      await chrome.debugger.detach(t);
    } catch {
      /* already detached */
    }
  }
}

/** Attach briefly to print the tab to a vector PDF. */
export async function printTabToPdf(tabId: number): Promise<Uint8Array> {
  const e = new CdpEngine();
  try {
    await e.attach(tabId);
    return await e.printToPdf();
  } finally {
    await e.end();
  }
}
