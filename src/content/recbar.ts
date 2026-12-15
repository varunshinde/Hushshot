import { initCoreI18n, tc } from '../i18n/core';
import { getLang } from '../i18n/t';
import { langInfo } from '../i18n/langs';
/**
 * Floating recording controls, injected into the tab being recorded: timer,
 * Pause/Resume, Stop, Discard and Pop out. It is part of the page, so it
 * shows in the recording until it's popped out into an always-on-top
 * Picture-in-Picture window (Chrome allows that only after a click on the
 * page, so it can't open by itself). Buttons send requests to the
 * background, which only accepts them from the tab being recorded.
 */

type Action = 'pause' | 'resume' | 'stop' | 'discard';

const POS_KEY = 'recBarPos';

const CSS = `
  .bar { display: inline-flex; align-items: center; gap: 4px; padding: 5px 6px 5px 4px; border-radius: 999px;
    background: rgba(20, 22, 28, .94); color: #fff; font: 600 13px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    box-shadow: 0 6px 24px rgba(0, 0, 0, .35); user-select: none; -webkit-user-select: none; }
  .grip { width: 14px; height: 24px; cursor: grab; display: grid; place-items: center; opacity: .55; }
  .grip:active { cursor: grabbing; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #ff4d4f; margin: 0 4px 0 2px; animation: blink 1.2s infinite; flex: none; }
  .paused .dot { background: #9aa0a6; animation: none; }
  @keyframes blink { 50% { opacity: .3; } }
  @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
  .time { font-variant-numeric: tabular-nums; min-width: 38px; margin-inline-end: 4px; direction: ltr; }
  button { all: unset; box-sizing: border-box; height: 28px; min-width: 28px; padding: 0 8px; border-radius: 999px; display: inline-flex;
    align-items: center; justify-content: center; gap: 5px; cursor: pointer; color: #fff; font: inherit; font-weight: 600; font-size: 12px; }
  button:hover { background: rgba(255, 255, 255, .14); }
  button:focus-visible { outline: 2px solid #ffc24a; outline-offset: 1px; }
  button.stop { background: #d93025; }
  button.stop:hover { background: #e8453c; }
  button.confirm { background: #5f2120; color: #ffb4ab; }
  svg { width: 15px; height: 15px; display: block; }
  .pip-only { display: none; }
  .hidden { display: none; }
  button.on { background: #ffc24a; color: #2a1a05; }
  .in-pip .pip-hide { display: none; }
  .in-pip .pip-only { display: inline-flex; }
`;

const ICON = {
  grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M9 5v14M15 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  draw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/></svg>',
  popout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/></svg>',
};

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** A <span> holding text (never parsed as HTML: translations are text). */
function withText(text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.textContent = text;
  return s;
}

function button(cls: string, label: string, icon: string, text?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = cls;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = icon;
  if (text) b.append(withText(text));
  return b;
}

const getDir = () => langInfo(getLang()).dir;

export async function installRecBar() {
  const w = window as unknown as { __hushshotRecBar?: boolean };
  if (w.__hushshotRecBar) return;
  w.__hushshotRecBar = true;
  await initCoreI18n();

  const host = document.createElement('hushshot-recbar');
  host.style.cssText = 'all: initial; position: fixed; left: 16px; bottom: 16px; z-index: 2147483647;';
  // Closed, so the page's own scripts can't reach the buttons (tests use an open root to inspect it).
  const shadow = host.attachShadow({ mode: import.meta.env.MODE === 'e2e' ? 'open' : 'closed' });
  const style = document.createElement('style');
  style.textContent = CSS;
  shadow.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', tc('recbar.label'));
  bar.dir = getDir();
  const grip = document.createElement('div');
  grip.className = 'grip pip-hide';
  grip.title = tc('recbar.move');
  grip.innerHTML = ICON.grip;
  const dot = document.createElement('span');
  dot.className = 'dot';
  const time = document.createElement('span');
  time.className = 'time';
  time.setAttribute('role', 'timer');
  time.textContent = '0:00';
  const pauseBtn = button('pause', tc('recbar.pause'), ICON.pause);
  const stopBtn = button('stop', tc('recbar.stop.title'), ICON.stop, tc('recbar.stop'));
  const discardBtn = button('discard', tc('recbar.discard'), ICON.trash);
  const drawBtn = button('draw hidden', tc('recbar.draw'), ICON.draw);
  const popBtn = button('popout pip-hide', tc('recbar.popout'), ICON.popout);
  bar.append(grip, dot, time, pauseBtn, stopBtn, discardBtn, drawBtn, popBtn);
  shadow.appendChild(bar);
  document.documentElement.appendChild(host);

  let paused = false;
  let pip: Window | null = null;
  const send = (action: Action) => chrome.runtime.sendMessage({ target: 'background', type: 'content-rec', action }).catch(() => {});

  // Only real clicks count: a script on the recorded page must not stop or discard the recording.
  const real = (fn: () => void) => (e: Event) => {
    if (e.isTrusted) fn();
  };
  pauseBtn.addEventListener('click', real(() => send(paused ? 'resume' : 'pause')));
  stopBtn.addEventListener('click', real(() => {
    stopBtn.disabled = true;
    send('stop');
  }));
  // No confirm() dialog: it would show up in the recording. A second click confirms.
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  discardBtn.addEventListener('click', real(() => {
    if (discardBtn.classList.contains('confirm')) {
      clearTimeout(confirmTimer);
      send('discard');
      return;
    }
    discardBtn.classList.add('confirm');
    discardBtn.innerHTML = ICON.trash;
    discardBtn.append(withText(tc('recbar.discardConfirm')));
    confirmTimer = setTimeout(() => {
      discardBtn.classList.remove('confirm');
      discardBtn.innerHTML = ICON.trash;
    }, 3000);
  }));

  drawBtn.addEventListener('click', real(() => {
    chrome.runtime.sendMessage({ target: 'background', type: 'content-draw' }).catch(() => {});
  }));

  // Drag by the grip; the position is remembered.
  const place = (x: number, y: number) => {
    const r = bar.getBoundingClientRect();
    const cx = Math.min(Math.max(0, x), innerWidth - r.width);
    const cy = Math.min(Math.max(0, y), innerHeight - r.height);
    Object.assign(host.style, { left: `${cx}px`, top: `${cy}px`, bottom: 'auto' });
    return { x: cx, y: cy };
  };
  chrome.storage.local
    .get(POS_KEY)
    .then((v) => {
      const p = v[POS_KEY] as { x: number; y: number } | undefined;
      if (p) place(p.x, p.y);
    })
    .catch(() => {});
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const start = bar.getBoundingClientRect();
    const dx = e.clientX - start.left;
    const dy = e.clientY - start.top;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => place(ev.clientX - dx, ev.clientY - dy);
    const up = (ev: PointerEvent) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      void chrome.storage.local.set({ [POS_KEY]: place(ev.clientX - dx, ev.clientY - dy) }).catch(() => {});
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
  });

  // Pop out into an always-on-top window that isn't part of the page, so it's not recorded.
  const dockBack = () => {
    pip = null;
    bar.classList.remove('in-pip');
    shadow.appendChild(bar);
    host.style.display = '';
  };
  popBtn.addEventListener('click', async (e) => {
    if (!e.isTrusted) return;
    const api = (window as unknown as { documentPictureInPicture?: { requestWindow(o: { width: number; height: number }): Promise<Window> } }).documentPictureInPicture;
    if (!api || pip) return;
    try {
      pip = await api.requestWindow({ width: 300, height: 52 });
      const st = pip.document.createElement('style');
      st.textContent = `${CSS} html, body { margin: 0; height: 100%; background: #14161c; } body { display: grid; place-items: center; } .bar { box-shadow: none; }`;
      pip.document.head.appendChild(st);
      pip.document.title = tc('recbar.label');
      bar.classList.add('in-pip');
      pip.document.body.appendChild(bar);
      host.style.display = 'none';
      pip.addEventListener('pagehide', dockBack, { once: true });
    } catch {
      pip = null;
    }
  });

  const remove = () => {
    clearTimeout(confirmTimer);
    try {
      pip?.close();
    } catch {
      /* already closed */
    }
    host.remove();
    w.__hushshotRecBar = false;
    chrome.runtime.onMessage.removeListener(onMessage);
  };

  function onMessage(msg: unknown, sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id) return;
    const m = msg as { target?: string; type?: string; elapsedMs?: number; paused?: boolean; draw?: boolean; on?: boolean };
    if (m?.target !== 'recbar') return;
    if (m.type === 'tick') {
      time.textContent = fmt(m.elapsedMs ?? 0);
      paused = !!m.paused;
      bar.classList.toggle('paused', paused);
      pauseBtn.innerHTML = paused ? ICON.play : ICON.pause;
      pauseBtn.title = tc(paused ? 'recbar.resume' : 'recbar.pause');
      pauseBtn.setAttribute('aria-label', tc(paused ? 'recbar.resume' : 'recbar.pause'));
    } else if (m.type === 'caps') drawBtn.classList.toggle('hidden', !m.draw);
    else if (m.type === 'draw') {
      drawBtn.classList.toggle('on', !!m.on);
      drawBtn.setAttribute('aria-pressed', String(!!m.on));
    } else if (m.type === 'end') remove();
  }
  chrome.runtime.onMessage.addListener(onMessage);
}
