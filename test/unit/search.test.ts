import { describe, expect, it } from 'vitest';
import { findRanges, fold, indexWords, matchBoxes, matchItem, searchable, searchableWords, searchTerms, snippet } from '../../src/lib/text/search';
import { toMarkdown, toPlainText } from '../../src/lib/text/words';
import { findSensitive } from '../../src/annotate/detect';
import type { EditDoc } from '../../src/annotate/model';
import type { Rect, Word } from '../../src/lib/types';

/** Words of 10 px a letter, 20 px high; each string is a line. */
const page = (...lines: string[]): Word[] =>
  lines.flatMap((l, line) => {
    let x = 0;
    return l.split(' ').map((text) => {
      const w = { text, x, y: line * 30, w: text.length * 10, h: 20, source: 'dom' as const, conf: 100, line, block: 0, tag: 'p' };
      x += w.w + 10;
      return w;
    });
  });
const find = (words: Word[], q: string) => matchItem(searchable('A page', 'https://example.com/x', words), searchTerms(q));
const boxes = (words: Word[], q: string) => {
  const idx = indexWords(words);
  const round = (r: Rect) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
  return findRanges(idx.hay, searchTerms(q)).map((r) => matchBoxes(idx, words, r).map(round));
};

describe('comparing text', () => {
  it.each([
    ['Café', 'cafe'],
    ['ÉLÈVE', 'eleve'],
    ['ﬁnance', 'finance'],
    ['Ёлка', 'елка'],
    ['مُحَمَّد', 'محمد'],
    ['أحمد', 'احمد'],
    ['ｗｅｂ', 'web'],
    ['don’t', "don't"],
    ['co\u00adoperate', 'cooperate'],
  ])('%s is found with %s', (a, b) => expect(fold(a)).toBe(fold(b)));

  it('keeps vowel signs that make a different word', () => {
    expect(fold('की')).not.toBe(fold('का'));
    expect(fold('কি')).not.toBe(fold('কা'));
  });
});

describe('finding a capture', () => {
  const words = page('Annual report 2026', 'Revenue grew by twelve percent');

  it('by its words, title or address, with all terms needed', () => {
    expect(find(words, 'REVENUE').found).toBe(true);
    expect(find(words, 'report revenue').found).toBe(true);
    expect(find(words, 'report example.com page').found).toBe(true);
    expect(find(words, 'report losses').found).toBe(false);
    expect(find(words, '   ').found).toBe(false);
    expect(matchItem(searchable('Видео', ''), searchTerms('видео')).found).toBe(true);
  });

  it('by an address in another alphabet', () => {
    expect(matchItem(searchable('x', 'https://zh.wikipedia.org/wiki/%E5%8C%97%E4%BA%AC'), searchTerms('北京')).found).toBe(true);
    expect(matchItem(searchable('x', 'https://e.com/%E0%A4%A'), searchTerms('e.com')).found).toBe(true);
  });

  it('shows the words around the match as written', () => {
    expect(find(words, 'grew').snippet).toEqual({ before: 'Annual report 2026 Revenue ', hit: 'grew', after: ' by twelve percent' });
    expect(find(words, 'repo').snippet!.hit).toBe('report');
    expect(find(words, 'example').snippet).toBeUndefined();
    const long = page(Array.from({ length: 80 }, (_, i) => `word${i}`).join(' '));
    const s = find(long, 'word40').snippet!;
    expect(s.hit).toBe('word40');
    expect(s.before.startsWith('…')).toBe(true);
    expect(s.after.endsWith('…')).toBe(true);
    expect((s.before + s.after).length).toBeLessThan(180);
  });

  it('never finds text that is hidden or cropped out', () => {
    const edits = { v: 1, items: [{ id: 'a', kind: 'redact', mode: 'box', color: '#000', width: 1, opacity: 1, r: { x: 0, y: 30, width: 60, height: 20 } }], beautify: null, rotate: 0, scale: 1 } as EditDoc;
    expect(find(searchableWords({ words, edits, crop: null }), 'revenue').found).toBe(false);
    expect(find(searchableWords({ words, edits, crop: null }), 'grew').found).toBe(true);
    const crop = { x: 0, y: 0, width: 500, height: 25 };
    expect(find(searchableWords({ words, edits: undefined, crop }), 'grew').found).toBe(false);
    expect(find(searchableWords({ words, edits: undefined, crop }), 'annual').found).toBe(true);
  });
});

describe('where a match is', () => {
  it('covers whole words, one box a line', () => {
    const words = page('Annual report', 'report again');
    expect(boxes(words, 'repo')).toEqual([[{ x: 70, y: 0, width: 60, height: 20 }], [{ x: 0, y: 30, width: 60, height: 20 }]]);
  });

  it('overlapping terms are one match', () => {
    expect(boxes(page('reporting'), 'report porting')).toHaveLength(1);
  });

  /** Chinese: no spaces, so a wrapped sentence is one long word in pieces. */
  const zh: Word[] = [
    { ...page('机器学习是')[0] },
    { ...page('人工智能的分支')[0], y: 30, line: 1, cont: 0 },
  ];

  it('finds Chinese inside a phrase and across the end of a line', () => {
    expect(boxes(zh, '学习')).toEqual([[{ x: 20, y: 0, width: 20, height: 20 }]]);
    const across = boxes(zh, '是人工');
    expect(across).toHaveLength(1);
    expect(across[0]).toEqual([
      { x: 40, y: 0, width: 10, height: 20 },
      { x: 0, y: 30, width: 20, height: 20 },
    ]);
    expect(find(zh, '人工智能').snippet).toEqual({ before: '机器学习是', hit: '人工智能', after: '的分支' });
  });

  it('puts a wrapped word back together, but not over text that was hidden', () => {
    expect(toPlainText(zh)).toBe('机器学习是人工智能的分支\n');
    expect(toMarkdown(zh)).toBe('机器学习是人工智能的分支\n');
    const three = [...zh, { ...page('它很有用')[0], y: 60, line: 2, cont: 1 }];
    expect(toPlainText([three[0], three[2]])).toBe('机器学习是\n它很有用\n');
    expect(find([three[0], three[2]], '是它').found).toBe(true); // next to each other in one paragraph
  });

  it('private info that wraps is covered on every line', () => {
    const mail: Word[] = [{ ...page('someone.long@')[0] }, { ...page('example.com today')[0], y: 30, line: 1, cont: 0 }, { ...page('example.com today')[1], y: 30, line: 1 }];
    const [f] = findSensitive(mail, 0);
    expect(f).toMatchObject({ kind: 'email', text: 'someone.long@example.com', rect: { x: 0, y: 0, width: 130, height: 50 } });
  });

  it('is quick on a long page and stops at the limit', () => {
    const idx = indexWords(page(Array.from({ length: 20000 }, () => 'aa').join(' ')));
    expect(findRanges(idx.hay, ['a'], 500)).toHaveLength(500);
    expect(snippet(idx, { start: 0, end: 1 }).hit).toBe('aa');
  });
});
