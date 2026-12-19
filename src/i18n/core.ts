/**
 * Translations for the service worker and the scripts injected into pages. Every language's
 * core catalogue is bundled (they are small), because service workers can't load code later.
 * Pages use ./page instead, which loads only the language in use.
 */
import enCore from './en/core';
import type { Msg, Vars } from './format';
import { resolveLang, type Lang } from './langs';
import { t, useMessages, type CoreKey } from './t';

const locales = import.meta.glob<Record<string, Msg>>('./locales/*/core.json', { eager: true, import: 'default' });

export const coreCatalogue = (lang: Lang): Record<string, Msg> => (lang === 'en' ? enCore : (locales[`./locales/${lang}/core.json`] ?? {}));

/** Use this language as is: for scripts that can't read the setting themselves. */
export function useCoreLang(lang: Lang) {
  useMessages(lang, [coreCatalogue(lang)], [enCore]);
}

function apply(pref: unknown) {
  useCoreLang(resolveLang(pref));
}

// English until the setting is read, so nothing ever shows a bare key.
useMessages('en', [enCore], [enCore]);

let started: Promise<void> | undefined;
/** Load the Language setting and follow changes to it. Safe to call more than once. */
export function initCoreI18n(): Promise<void> {
  return (started ??= (async () => {
    if (typeof chrome === 'undefined' || !chrome.storage) return; // a frame from another site: useCoreLang sets it
    const got = await chrome.storage.local.get('settings').catch(() => ({}) as Record<string, unknown>);
    apply((got.settings as { language?: unknown } | undefined)?.language);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && 'settings' in changes) apply((changes.settings.newValue as { language?: unknown } | undefined)?.language);
    });
  })());
}

/** Text that can be shown from the service worker or an injected script. */
export const tc = (key: CoreKey, vars?: Vars): string => t(key, vars);
