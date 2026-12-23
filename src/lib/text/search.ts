import { visibleWords } from '../../annotate/redact';
import type { CaptureRecord, Rect, Word } from '../types';
import { wordsInRect } from './words';

/**
 * Search in saved captures. Everything here works on text that is read when it's
 * needed and kept only in memory: no index is stored.
 */

/** Marks that are left out when comparing: accents, Arabic vowel marks and stretching, invisible characters. */
const IGNORED = /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\u00ad\u200b-\u200f\u2060\ufeff]/g;

/** The form text is compared in. Vowel signs of Hindi, Bengali and similar scripts stay, as they make different words. */
export const fold = (s: string): string => s.normalize('NFKD').replace(IGNORED, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const unspacedEnd = (s: string) => UNSPACED.test([...s].pop() ?? '');
const unspacedStart = (s: string) => UNSPACED.test([...s][0] ?? '');

/** What was typed, as the parts that must all be found. */
export const searchTerms = (query: string): string[] => [...new Set(fold(query).split(/\s+/).filter(Boolean))];

export interface TextIndex {
  /** Every word as written, and what stands before it: a space or nothing. */
  texts: string[];
  gaps: boolean[];
  /** Folded text, and where each word starts in it. */
  hay: string;
  starts: number[];
}

export function indexWords(words: Word[]): TextIndex {
  const idx: TextIndex = { texts: [], gaps: [], hay: '', starts: [] };
  const parts: string[] = [];
  let at = 0;
  let prev: Word | undefined;
  for (const w of words) {
    const glued = !!prev && (w.cont === prev.line || (w.block === prev.block && unspacedEnd(prev.text) && unspacedStart(w.text)));
    const gap = !!prev && !glued;
    const f = fold(w.text);
    if (gap) parts.push(' ');
    parts.push(f);
    at += gap ? 1 : 0;
    idx.texts.push(w.text);
    idx.gaps.push(gap);
    idx.starts.push(at);
    at += f.length;
    prev = w;
  }
  idx.hay = parts.join('');
  return idx;
}

/** Words of a capture that may be found: not hidden by a redaction, and inside the crop. */
export function searchableWords(rec: Pick<CaptureRecord, 'words' | 'edits' | 'crop'>): Word[] {
  const words = visibleWords(rec.words, rec.edits);
  return rec.crop ? wordsInRect(words, rec.crop) : words;
}

export interface Range {
  start: number;
  end: number;
}

/** Every place where one of the terms stands, in reading order. Ranges that touch the same letters are one. */
export function findRanges(hay: string, terms: string[], limit = 2000): Range[] {
  const all: Range[] = [];
  for (const term of terms) {
    let n = 0;
    for (let i = hay.indexOf(term); i >= 0 && n < limit; i = hay.indexOf(term, i + term.length), n++) all.push({ start: i, end: i + term.length });
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Range[] = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r.start < last.end) last.end = Math.max(last.end, r.end);
    else if (out.length < limit) out.push({ ...r });
  }
  return out;
}

/** The word that holds position `at`. */
function wordAt(idx: TextIndex, at: number): number {
  let lo = 0;
  let hi = idx.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (idx.starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The part of word `i` that a range covers, as fractions. Whole words, except in scripts without spaces, where one "word" is a whole phrase. */
function covered(idx: TextIndex, i: number, r: Range): [number, number] {
  const len = fold(idx.texts[i]).length;
  if (!len || !UNSPACED.test(idx.texts[i])) return [0, 1];
  return [Math.max(0, r.start - idx.starts[i]) / len, Math.min(len, r.end - idx.starts[i]) / len];
}

/** Boxes over the words of a match, one per line. */
export function matchBoxes(idx: TextIndex, words: Word[], r: Range): Rect[] {
  const out: (Rect & { line: number })[] = [];
  for (let i = wordAt(idx, r.start); i < words.length && idx.starts[i] < r.end; i++) {
    const w = words[i];
    const [a, b] = covered(idx, i, r);
    if (b <= a) continue;
    const box = { x: w.x + w.w * a, y: w.y, width: w.w * (b - a), height: w.h, line: w.line };
    const last = out[out.length - 1];
    if (last?.line === w.line) {
      const x = Math.min(last.x, box.x);
      const y = Math.min(last.y, box.y);
      Object.assign(last, { x, y, width: Math.max(last.x + last.width, box.x + box.width) - x, height: Math.max(last.y + last.height, box.y + box.height) - y });
    } else out.push(box);
  }
  return out.map(({ line: _, ...box }) => box);
}

export interface Snippet {
  before: string;
  hit: string;
  after: string;
}

const BEFORE = 36;
const AFTER = 90;

/** The words around a match, as written on the page. */
export function snippet(idx: TextIndex, r: Range): Snippet {
  const first = wordAt(idx, r.start);
  let last = first;
  while (last + 1 < idx.texts.length && idx.starts[last + 1] < r.end) last++;
  const cut = (i: number, side: 0 | 1) => {
    const chars = [...idx.texts[i]];
    const n = Math.round(covered(idx, i, r)[side] * chars.length);
    return [chars.slice(0, n).join(''), chars.slice(n).join('')];
  };
  const [lead, firstRest] = cut(first, 0);
  const [, tail] = cut(last, 1);
  let hit = '';
  for (let i = first; i <= last; i++) {
    let s = i === first ? firstRest : idx.texts[i];
    if (i === last && tail) s = s.slice(0, s.length - tail.length);
    hit += (i > first && idx.gaps[i] ? ' ' : '') + s;
  }
  let before = lead;
  let i = first;
  while (i > 0 && before.length < BEFORE) {
    before = idx.texts[i - 1] + (idx.gaps[i] ? ' ' : '') + before;
    i--;
  }
  let more = i > 0;
  if (before.length > BEFORE * 2) {
    before = [...before].slice(-BEFORE).join('');
    more = true;
  }
  let after = tail;
  let j = last;
  while (j + 1 < idx.texts.length && after.length < AFTER) {
    j++;
    after += (idx.gaps[j] ? ' ' : '') + idx.texts[j];
  }
  const rest = [...after];
  const cutOff = rest.length > AFTER + 40 || j + 1 < idx.texts.length;
  return { before: (more ? '…' : '') + before, hit, after: (rest.length > AFTER + 40 ? rest.slice(0, AFTER).join('') : after) + (cutOff ? '…' : '') };
}

/** A web address as people read it: without https:// and with other alphabets shown as letters. */
export function readableUrl(url: string): string {
  const s = url.replace(/^https?:\/\//, '');
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

export interface Searchable {
  title: string;
  /** Folded title and address. */
  about: string;
  text?: TextIndex;
}

export const searchable = (title: string, url: string, words?: Word[]): Searchable => ({
  title,
  about: `${fold(title)}\n${fold(readableUrl(url))}`,
  ...(words?.length && { text: indexWords(words) }),
});

/** Whether every term is found somewhere in the item, with the words around the first match in its text. */
export function matchItem(s: Searchable, terms: string[]): { found: boolean; snippet?: Snippet } {
  const hay = s.text?.hay ?? '';
  if (!terms.length || !terms.every((q) => s.about.includes(q) || hay.includes(q))) return { found: false };
  // The longest term says most about why it was found.
  const best = [...terms].sort((a, b) => b.length - a.length).find((q) => hay.includes(q));
  const at = best === undefined ? -1 : hay.indexOf(best);
  return { found: true, ...(at >= 0 && { snippet: snippet(s.text!, { start: at, end: at + best!.length }) }) };
}

const KEY = 'find';
/** Long enough for a new tab to open. */
const FRESH = 15_000;

/**
 * Tell the capture's page what was searched for. Goes through the browser's
 * in-memory storage, so it's never in an address, the history or on disk.
 */
export const passSearch = (id: string, query: string): void => void chrome.storage.session.set({ [KEY]: { id, query, at: Date.now() } });

/** The search a capture was opened from, if any: now, or as soon as it arrives. */
export function onSearchPassed(id: string, use: (query: string) => void): () => void {
  const take = (v: unknown) => {
    const f = v as { id: string; query: string; at: number } | undefined;
    if (!f || f.id !== id || Date.now() - f.at > FRESH) return;
    void chrome.storage.session.remove(KEY);
    use(f.query);
  };
  const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => area === 'session' && c[KEY]?.newValue && take(c[KEY].newValue);
  chrome.storage.onChanged.addListener(onChange);
  void chrome.storage.session.get(KEY).then((s) => take(s[KEY]));
  return () => chrome.storage.onChanged.removeListener(onChange);
}
