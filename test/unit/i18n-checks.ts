import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeholders, type Msg } from '../../src/i18n/format';

/** Words that really are the same as English in a language (checked by hand), so anything else left in English is caught. */
const SAME_AS_ENGLISH: Record<string, string[]> = JSON.parse(readFileSync(join(import.meta.dirname, '../../src/i18n/locales/same-as-english.json'), 'utf8'));

/** Text that is the same in every language: names, formats, units. */
const SAME_EVERYWHERE = /^(Hushshot|Pro|PNG|PDF|JPEG|WebP|WebM|MP4|GIF|A4|OK|1080p \(Full HD\)|[\w\s{}()×·:%./–…-]*\{\w+\}[\s{}()×·:%./–…\w-]*|[\d\s{}()×·:%./–…-]*(px|fps|p)?)$/;

/** Checks one language's catalogue against the English one: same keys, same placeholders, every plural form, nothing left in English. */
export function checkCatalogue(code: string, name: string, en: Record<string, Msg>, tr: Record<string, Msg>, same: string[] = SAME_AS_ENGLISH[code] ?? []) {
  describe(`${name} catalogue`, () => {
    const cats = new Intl.PluralRules(code).resolvedOptions().pluralCategories;

    it('has every message and nothing extra', () => {
      expect(Object.keys(tr).filter((k) => !(k in en))).toEqual([]);
      expect(Object.keys(en).filter((k) => !(k in tr))).toEqual([]);
    });

    it.each(Object.keys(en))('%s', (key) => {
      const src = en[key];
      const msg = tr[key];
      if (msg === undefined) return; // reported above
      // Same placeholders, so nothing is lost or invented.
      expect(placeholders(msg), 'placeholders').toEqual(placeholders(src));
      if (typeof src === 'string') {
        expect(typeof msg, 'plain text').toBe('string');
      } else {
        expect(typeof msg, 'plural forms').toBe('object');
        for (const c of cats) expect((msg as Record<string, string>)[c], `plural form "${c}"`).toBeTruthy();
      }
      const texts = typeof msg === 'string' ? [msg] : Object.values(msg);
      for (const s of texts) {
        expect(s.trim(), 'not empty').not.toBe('');
        expect(s, 'no stray HTML').not.toMatch(/<\/?[a-z][^>]*>/i);
      }
      // Left in English by mistake?
      if (typeof src === 'string' && typeof msg === 'string' && src.length > 3 && !SAME_EVERYWHERE.test(src) && !same.includes(key)) {
        expect(msg, 'translated').not.toBe(src);
      }
    });
  });
}
