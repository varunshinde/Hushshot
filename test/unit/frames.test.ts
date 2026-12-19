import { describe, expect, it } from 'vitest';
import { placeFrame, stateInTab } from '../../src/background/frames';
import type { ScrollState } from '../../src/content';

const host = (x: number, y: number, width: number, height: number, vw = 1280, vh = 800) => ({ box: { x, y, width, height }, viewport: { width: vw, height: vh }, innerWidth: vw, dpr: 2 });
const state = (width: number, height: number): ScrollState => ({ x: 0, y: 500, winX: 0, winY: 500, innerWidth: width, cancelled: false, view: { x: 0, y: 0, width, height, offsetX: 0, offsetY: 0 } });

describe('frames', () => {
  it('places a frame that is fully on screen', () => {
    const st = stateInTab(state(1080, 750), placeFrame([host(200, 50, 1080, 750)]));
    expect(st.view).toEqual({ x: 200, y: 50, width: 1080, height: 750, offsetX: 0, offsetY: 0 });
    expect([st.innerWidth, st.y]).toEqual([1280, 500]);
  });

  it('adds up nested frames', () => {
    const p = placeFrame([host(200, 50, 1080, 750), host(100, 20, 900, 700, 1080, 750)]);
    expect(stateInTab(state(900, 700), p).view).toEqual({ x: 300, y: 70, width: 900, height: 700, offsetX: 0, offsetY: 0 });
  });

  it('uses only the part that is on screen', () => {
    const p = placeFrame([host(-50, -100, 600, 2000)]);
    expect(stateInTab(state(600, 2000), p).view).toEqual({ x: 0, y: 0, width: 550, height: 800, offsetX: 50, offsetY: 100 });
  });

  it('keeps a panel inside the frame in its place', () => {
    const st = state(1080, 750);
    st.view = { x: 30, y: 40, width: 500, height: 600, offsetX: 0, offsetY: 0 };
    expect(stateInTab(st, placeFrame([host(200, 50, 1080, 750)])).view).toEqual({ x: 230, y: 90, width: 500, height: 600, offsetX: 0, offsetY: 0 });
  });
});
