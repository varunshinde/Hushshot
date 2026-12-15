import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import enCore from '../../src/i18n/en/core';
import enUi from '../../src/i18n/en/ui';
import { format, type Msg } from '../../src/i18n/format';
import { LANGS, matchLang, resolveLang } from '../../src/i18n/langs';
import { checkCatalogue } from './i18n-checks';

const LOCALES = join(import.meta.dirname, '../../src/i18n/locales');
const SRC = join(import.meta.dirname, '../../src');
const catalogues = { core: enCore as Record<string, Msg>, ui: enUi as Record<string, Msg> };
const load = (code: string, part: 'core' | 'ui'): Record<string, Msg> => {
  const file = join(LOCALES, code, `${part}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
};

describe('choosing a language', () => {
  it('follows Chrome’s language, using the closest one Hushshot has', () => {
    expect(matchLang('fr')).toBe('fr');
    expect(matchLang('fr-CA')).toBe('fr');
    expect(matchLang('pt-PT')).toBe('pt-BR');
    expect(matchLang('pt_BR')).toBe('pt-BR');
    expect(matchLang('es-419')).toBe('es');
    expect(matchLang('zh-TW')).toBe('zh-CN');
    expect(matchLang('zh-CN')).toBe('zh-CN');
    expect(matchLang('ar-EG')).toBe('ar');
    expect(matchLang('en-GB')).toBe('en');
    expect(matchLang('de')).toBe('en');
    expect(matchLang('')).toBe('en');
  });

  it('uses the chosen language when one is set', () => {
    expect(resolveLang('hi', 'fr-FR')).toBe('hi');
    expect(resolveLang('auto', 'ru-RU')).toBe('ru');
    expect(resolveLang('xx', 'bn-BD')).toBe('bn');
    expect(resolveLang(undefined, 'id')).toBe('id');
  });
});

describe('message formatting', () => {
  it('picks the plural form the language needs', () => {
    const m: Msg = { one: '{count} word', few: '{count} few', many: '{count} many', other: '{count} words' };
    expect(format('en', m, { count: 1 })).toBe('1 word');
    expect(format('en', m, { count: 2 })).toBe('2 words');
    expect(format('ru', m, { count: 3 })).toBe('3 few');
    expect(format('ru', m, { count: 5 })).toBe('5 many');
    expect(format('en', m, { count: 1234 })).toBe('1,234 words');
  });
});

describe('English catalogue', () => {
  it('has no key in both catalogues', () => {
    const both = Object.keys(enCore).filter((k) => k in enUi);
    expect(both).toEqual([]);
  });

  it('every key is used by the code', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (/\.tsx?$/.test(e.name) && !dir.includes('/i18n')) files.push(readFileSync(join(dir, e.name), 'utf8'));
      }
    };
    walk(SRC);
    const code = files.join('\n') + readFileSync(join(import.meta.dirname, '../../scripts/manifest-locales.ts'), 'utf8');
    // Keys built at run time, like `quality.${q}.short`: every template literal becomes a pattern.
    const patterns = [...code.matchAll(/`([a-z][\w.-]*\$\{[^`]*)`/g)].map(
      (m) => new RegExp(`^${m[1].split(/\$\{[^}]*\}/).map((p) => p.replace(/[.]/g, '\\.')).join('[\\w-]+')}$`),
    );
    const unused = Object.keys({ ...enCore, ...enUi }).filter((k) => !code.includes(`'${k}'`) && !patterns.some((r) => r.test(k)));
    expect(unused).toEqual([]);
  });
});

describe.each(LANGS.filter((l) => l.code !== 'en'))('$name ($code)', ({ code }) => {
  for (const part of ['core', 'ui'] as const) checkCatalogue(code, part, catalogues[part], load(code, part));

  it('store description fits Chrome’s 132-character limit', () => {
    expect(String(load(code, 'ui')['ext.description'] ?? '').length).toBeLessThanOrEqual(132);
  });
});
