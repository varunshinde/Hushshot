import type { ComponentChild } from 'preact';
import { formatNumber, isolate } from './format';
import { langInfo } from './langs';
import { getLang, t, type Key } from './t';

/**
 * Like t, but placeholders can be elements: tj('popup.tipEsc', { key: <kbd>Esc</kbd> }).
 * Translators move {key} wherever their grammar needs it.
 */
export function tj(key: Key, parts: Record<string, ComponentChild>): ComponentChild[] {
  const text = t(key, Object.fromEntries(Object.entries(parts).filter(([, v]) => typeof v === 'string' || typeof v === 'number')) as Record<string, string | number>);
  const out: ComponentChild[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (!(m[1] in parts)) continue;
    out.push(text.slice(last, m.index));
    const p = parts[m[1]];
    const s = typeof p === 'number' ? formatNumber(getLang(), p) : p;
    out.push(typeof s === 'string' && langInfo(getLang()).dir === 'rtl' ? isolate(s) : s);
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
