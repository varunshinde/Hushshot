/** Translations for extension pages: loads only the language in use, then sets <html lang dir>. */
import enCore from './en/core';
import enUi from './en/ui';
import type { Msg } from './format';
import { langInfo, resolveLang, type Lang } from './langs';
import { addMessages, getLang, useMessages } from './t';

const ui = import.meta.glob<Record<string, Msg>>('./locales/*/ui.json', { import: 'default' });
const core = import.meta.glob<Record<string, Msg>>('./locales/*/core.json', { import: 'default' });

type Extra = (lang: Lang) => Promise<{ dict: Record<string, Msg>; english: Record<string, Msg> }>;
const extras: Extra[] = [];
/** Pro adds its own catalogue through this. */
export const addCatalogue = (load: Extra) => void extras.push(load);

export async function loadLanguage(lang: Lang): Promise<void> {
  const dicts = lang === 'en' ? [enCore, enUi] : await Promise.all([core[`./locales/${lang}/core.json`]?.() ?? {}, ui[`./locales/${lang}/ui.json`]?.() ?? {}]);
  useMessages(lang, dicts, [enCore, enUi]);
  for (const load of extras) {
    const { dict, english } = await load(lang);
    addMessages(dict, english);
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.documentElement.dir = langInfo(lang).dir;
  }
}

/** Call before the first render. Returns the language chosen. */
export async function initI18n(): Promise<Lang> {
  const got = await chrome.storage.local.get('settings').catch(() => ({}) as Record<string, unknown>);
  await loadLanguage(resolveLang((got.settings as { language?: unknown } | undefined)?.language));
  return getLang();
}

/** Run `cb` when the Language setting changes to a different language. */
export function onLanguageChange(cb: (lang: Lang) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !('settings' in changes)) return;
    const next = resolveLang((changes.settings.newValue as { language?: unknown } | undefined)?.language);
    if (next !== getLang()) cb(next);
  });
}
