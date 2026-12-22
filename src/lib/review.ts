import { captureTimes } from './storage/db';

/**
 * When to ask for a rating. Everything is counted on this computer and nothing is sent:
 * the store page opens only when the user picks a star or a button.
 */
export const REVIEW_URL = 'https://chromewebstore.google.com/detail/hushshot/hhefohbdbmjblbchbpnpldebgklbgfle/reviews';
export const REPORT_URL = 'https://hushshot.app/help.html#report';

const KEY = 'review';
const DAY = 86_400_000;

export const RULES = {
  /** Time since the first use. */
  minAge: 7 * DAY,
  /** Files saved or copied, on this many different days. */
  minSaves: 5,
  minDays: 3,
  /** No asking for this long after something failed. */
  quietAfterError: 7 * DAY,
  /** Asked again once, this long after "Not now". */
  askAgain: 90 * DAY,
  maxAsks: 2,
} as const;

export interface ReviewState {
  /** First use, in ms. */
  first: number;
  saves: number;
  /** Different days with a save (yyyy-mm-dd), only as many as the rule needs. */
  days: string[];
  lastError?: number;
  asks: number;
  lastAsk?: number;
  /** The user picked a star, or opened the store from Settings: never ask again. */
  done?: boolean;
}

const localDay = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const freshState = (first: number): ReviewState => ({ first, saves: 0, days: [], asks: 0 });

export function withSave(s: ReviewState, now: number): ReviewState {
  const day = localDay(now);
  const days = s.days.includes(day) || s.days.length >= RULES.minDays ? s.days : [...s.days, day];
  return { ...s, saves: Math.min(s.saves + 1, RULES.minSaves), days };
}

export function shouldAsk(s: ReviewState, now: number): boolean {
  if (s.done || s.asks >= RULES.maxAsks) return false;
  if (now - s.first < RULES.minAge || s.saves < RULES.minSaves || s.days.length < RULES.minDays) return false;
  if (s.lastError !== undefined && now - s.lastError < RULES.quietAfterError) return false;
  return s.lastAsk === undefined || now - s.lastAsk >= RULES.askAgain;
}

async function load(now: number): Promise<ReviewState> {
  const saved = (await chrome.storage.local.get(KEY))[KEY] as ReviewState | undefined;
  if (saved) return saved;
  // People who had Hushshot before this existed: their oldest capture shows how long they've used it.
  const times = await captureTimes().catch(() => []);
  return freshState(times.reduce((min, c) => Math.min(min, c.createdAt), now));
}

/** One change at a time, also across open Hushshot tabs. */
async function change<T>(fn: (s: ReviewState, now: number) => { next: ReviewState; result: T }): Promise<T> {
  return await navigator.locks.request('hushshot-review', async () => {
    const now = Date.now();
    const { next, result } = fn(await load(now), now);
    await chrome.storage.local.set({ [KEY]: next });
    return result;
  });
}

/** Something was saved or copied. Resolves to whether this is a good moment to ask. */
export const noteSave = (): Promise<boolean> =>
  change((s, now) => {
    const next = withSave(s, now);
    return { next, result: shouldAsk(next, now) };
  });

export const noteError = (): Promise<void> => change((s, now) => ({ next: { ...s, lastError: now }, result: undefined }));

/** Take this turn to ask. False if another tab just did. Closing the tab counts as "Not now". */
export const claimAsk = (): Promise<boolean> =>
  change((s, now) => (shouldAsk(s, now) ? { next: { ...s, asks: s.asks + 1, lastAsk: now }, result: true } : { next: s, result: false }));

export const reviewDone = (): Promise<void> => change((s) => ({ next: { ...s, done: true }, result: undefined }));

export const openReviewPage = (): void => {
  void reviewDone().catch(() => {});
  void chrome.tabs.create({ url: REVIEW_URL });
};
export const openReportPage = (): void => void chrome.tabs.create({ url: REPORT_URL });
