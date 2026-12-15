import type enCore from './en/core';
import type enUi from './en/ui';
import { format, type Msg, type Vars } from './format';
import type { Lang } from './langs';

export type CoreKey = keyof typeof enCore;
export type UiKey = keyof typeof enUi;
export type Key = CoreKey | UiKey;

let lang: Lang = 'en';
let active: Record<string, Msg> = {};
let english: Record<string, Msg> = {};

/** Switch language. `dicts` are this language's catalogues; `fallback` the English ones (never shown when tests pass). */
export function useMessages(l: Lang, dicts: Record<string, Msg>[], fallback: Record<string, Msg>[]): void {
  lang = l;
  active = Object.assign({}, ...dicts);
  english = Object.assign({}, ...fallback);
}

/** Add catalogues (Pro's) to the current language. */
export function addMessages(dict: Record<string, Msg>, fallback: Record<string, Msg>): void {
  Object.assign(active, dict);
  Object.assign(english, fallback);
}

export const getLang = (): Lang => lang;

/** The text for `key` in the current language, with {placeholders} filled in. */
export function t(key: Key, vars?: Vars): string {
  const msg = active[key] ?? english[key];
  if (msg === undefined) return key;
  return format(active[key] !== undefined ? lang : 'en', msg, vars);
}

/** Same as t, for keys added at run time (Pro's catalogue). */
export function tAny(key: string, vars?: Vars): string {
  return t(key as Key, vars);
}
