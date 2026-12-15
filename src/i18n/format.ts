import { langInfo, type Lang } from './langs';

/** A message: plain text, or one text per plural form (Intl.PluralRules categories) chosen by {count}. */
export type Msg = string | { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Vars = Record<string, string | number>;

const rules = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();

export function formatNumber(lang: Lang, n: number): string {
  let f = numbers.get(lang);
  // Western digits in every language: Chrome's own Arabic uses them, and translations contain them ("2×", "3-2-1").
  if (!f) numbers.set(lang, (f = new Intl.NumberFormat(`${lang}-u-nu-latn`, { maximumFractionDigits: 2 })));
  return f.format(n);
}

/** Pick the plural form for {count} and fill in {name} placeholders. Numbers are written the local way. */
export function format(lang: Lang, msg: Msg, vars?: Vars): string {
  let text: string;
  if (typeof msg === 'string') text = msg;
  else {
    const n = Number(vars?.count ?? 0);
    let r = rules.get(lang);
    if (!r) rules.set(lang, (r = new Intl.PluralRules(lang)));
    // An exact 0 may have its own wording ("No captures") even where the grammar has no zero form.
    text = (n === 0 && msg.zero) || msg[r.select(n) as keyof typeof msg] || msg.other;
  }
  if (!vars) return text;
  const rtl = langInfo(lang).dir === 'rtl';
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = vars[name];
    if (v === undefined) return all;
    const s = typeof v === 'number' ? formatNumber(lang, v) : v;
    return rtl ? isolate(s) : s;
  });
}

/**
 * Keeps a filled-in value (a file name, size, path or number) in its own reading order inside
 * right-to-left text, so "7.0 MB" or "Downloads/Hushshot" isn't reordered by the Arabic around it.
 */
export const isolate = (s: string) => `\u2068${s}\u2069`;

/** The {placeholders} a message uses, across all its plural forms. */
export function placeholders(msg: Msg): string[] {
  const texts = typeof msg === 'string' ? [msg] : Object.values(msg).filter((s): s is string => typeof s === 'string');
  return [...new Set(texts.flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();
}
