/**
 * The manifest's own text (store description, shortcut names) in every language, as Chrome's
 * _locales/<lang>/messages.json files. Generated from the same catalogues the screens use.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import en from '../src/i18n/en/ui';
import { LANGS } from '../src/i18n/langs';

const FIELDS: Record<string, keyof typeof en> = {
  extDescription: 'ext.description',
  cmdCaptureVisible: 'cmd.capture-visible',
  cmdCaptureFull: 'cmd.capture-full',
  cmdCaptureRegion: 'cmd.capture-region',
  cmdCaptureElement: 'cmd.capture-element',
  cmdRecordTab: 'cmd.record-tab',
};

const localeFile = (code: string) => resolve(import.meta.dirname, `../src/i18n/locales/${code}/ui.json`);

export function manifestLocales(): { contents: string; relativeDest: string }[] {
  return LANGS.filter((l) => l.code === 'en' || existsSync(localeFile(l.code))).map((l) => {
    const dict: Record<string, unknown> = l.code === 'en' ? en : JSON.parse(readFileSync(localeFile(l.code), 'utf8'));
    const messages = Object.fromEntries(
      Object.entries(FIELDS).map(([name, key]) => {
        const text = dict[key] ?? en[key];
        if (typeof text !== 'string') throw new Error(`${l.code}: ${key} missing`);
        return [name, { message: text }];
      }),
    );
    return { contents: `${JSON.stringify(messages, null, 2)}\n`, relativeDest: `_locales/${l.chrome}/messages.json` };
  });
}
