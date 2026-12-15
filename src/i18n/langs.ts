/**
 * The languages Hushshot speaks. `code` is a BCP 47 tag (used for Intl and <html lang>);
 * `chrome` is the matching _locales folder name. `name` is the language's own name, shown
 * in the Language setting so people can find theirs whatever language the page is in.
 */
export const LANGS = [
  { code: 'en', chrome: 'en', name: 'English', dir: 'ltr' },
  { code: 'zh-CN', chrome: 'zh_CN', name: '简体中文', dir: 'ltr' },
  { code: 'hi', chrome: 'hi', name: 'हिन्दी', dir: 'ltr' },
  { code: 'es', chrome: 'es', name: 'Español', dir: 'ltr' },
  { code: 'ar', chrome: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'fr', chrome: 'fr', name: 'Français', dir: 'ltr' },
  { code: 'bn', chrome: 'bn', name: 'বাংলা', dir: 'ltr' },
  { code: 'pt-BR', chrome: 'pt_BR', name: 'Português (Brasil)', dir: 'ltr' },
  { code: 'ru', chrome: 'ru', name: 'Русский', dir: 'ltr' },
  { code: 'id', chrome: 'id', name: 'Bahasa Indonesia', dir: 'ltr' },
] as const;

export type Lang = (typeof LANGS)[number]['code'];
/** The Language setting: follow Chrome's language, or a fixed one. */
export type LangPref = 'auto' | Lang;
export const LANG_PREFS: readonly LangPref[] = ['auto', ...LANGS.map((l) => l.code)];

export const langInfo = (code: Lang) => LANGS.find((l) => l.code === code)!;

/**
 * The closest language Hushshot has for a browser language tag such as "pt-PT", "es-419",
 * "zh-TW" or "fr-CA": an exact match, else the same base language, else English.
 */
export function matchLang(tag: string | undefined): Lang {
  const t = (tag ?? '').replace(/_/g, '-').toLowerCase();
  const exact = LANGS.find((l) => l.code.toLowerCase() === t);
  if (exact) return exact.code;
  const base = t.split('-')[0];
  const same = LANGS.find((l) => l.code.toLowerCase().split('-')[0] === base);
  return same?.code ?? 'en';
}

/** The language to show: the user's choice, or Chrome's own language when set to Automatic. */
export function resolveLang(pref: unknown, uiLanguage?: string): Lang {
  if (typeof pref === 'string' && pref !== 'auto' && LANGS.some((l) => l.code === pref)) return pref as Lang;
  const ui = uiLanguage ?? (typeof chrome !== 'undefined' ? chrome.i18n?.getUILanguage?.() : undefined) ?? (typeof navigator !== 'undefined' ? navigator.language : 'en');
  return matchLang(ui);
}
