import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import enUi from '../../src/i18n/en/ui';

export type UiKey = keyof typeof enUi;

/** A message in the given language, to find buttons by their label. */
export const msg = (code: string, key: UiKey): string => {
  const f = resolve(import.meta.dirname, `../../src/i18n/locales/${code}/ui.json`);
  return (code !== 'en' && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8'))[key] : undefined) ?? (enUi[key] as string);
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A pattern for a button's accessible name: the message with its {placeholders} filled in.
 * Filled-in values may be wrapped in direction isolates in right-to-left languages.
 */
export const label = (code: string, key: UiKey, vars: Record<string, string> = {}, opts: { start?: boolean } = {}) => {
  const parts = msg(code, key).split(/\{(\w+)\}/);
  const body = parts.map((p, i) => (i % 2 ? `\\u2068?${esc(vars[p] ?? '')}\\u2069?` : esc(p))).join('');
  return new RegExp(`${opts.start ? '^\\s*' : ''}${body}`);
};
