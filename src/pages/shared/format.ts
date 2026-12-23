import { formatNumber, isolate } from '../../i18n/format';
import { langInfo } from '../../i18n/langs';
import { getLang } from '../../i18n/t';

/** Sizes and dates keep their own reading order when shown inside right-to-left text. */
const own = (s: string) => (langInfo(getLang()).dir === 'rtl' ? isolate(s) : s);

export const fmtBytes = (n: number) =>
  own(n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
export const fmtPx = (w: number, h: number) => own(`${formatNumber(getLang(), Math.round(w))} × ${formatNumber(getLang(), Math.round(h))} px`);
/** In the extension's language (which may differ from Chrome's), with Western digits like the rest of the text. */
export const fmtDate = (t: number) => own(new Date(t).toLocaleString(`${getLang()}-u-nu-latn`, { dateStyle: 'medium', timeStyle: 'short' }));
export const fmtDay = (t: number) => own(new Date(t).toLocaleDateString(`${getLang()}-u-nu-latn`, { dateStyle: 'medium' }));
/** 0:07, 1:05:09 */
export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
