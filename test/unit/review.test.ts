import { describe, expect, it } from 'vitest';
import { freshState, RULES, shouldAsk, withSave, type ReviewState } from '../../src/lib/review';

const DAY = 86_400_000;
const start = new Date(2027, 0, 1, 12).getTime();
/** Someone who saves once a day from the first day. */
const saves = (days: number[]): ReviewState => days.reduce((s, d) => withSave(s, start + d * DAY), freshState(start));
const regular = saves([0, 1, 2, 5, 7]);
const later = (d: number) => start + d * DAY;

describe('when to ask for a rating', () => {
  it('asks a regular user after a week', () => {
    expect(shouldAsk(regular, later(7))).toBe(true);
  });

  it('not in the first week, however much they save', () => {
    const keen = saves([0, 0, 1, 1, 2, 2, 3, 3, 4, 5, 6]);
    expect(shouldAsk(keen, later(6.9))).toBe(false);
    expect(shouldAsk(keen, later(7))).toBe(true);
  });

  it('not with too few saves, or saves on too few days', () => {
    expect(shouldAsk(saves([0, 5, 9, 12]), later(12))).toBe(false);
    expect(shouldAsk(saves([0, 0, 0, 0, 0, 9, 9, 9]), later(9))).toBe(false);
  });

  it('not within a week of an error', () => {
    expect(shouldAsk({ ...regular, lastError: later(8) }, later(14.9))).toBe(false);
    expect(shouldAsk({ ...regular, lastError: later(8) }, later(15))).toBe(true);
  });

  it('asks once more after 90 days, and never a third time', () => {
    const asked = { ...regular, asks: 1, lastAsk: later(7) };
    expect(shouldAsk(asked, later(8))).toBe(false);
    expect(shouldAsk(asked, later(96.9))).toBe(false);
    expect(shouldAsk(asked, later(97))).toBe(true);
    expect(shouldAsk({ ...asked, asks: 2, lastAsk: later(97) }, later(5000))).toBe(false);
  });

  it('never after the user has answered', () => {
    expect(shouldAsk({ ...regular, done: true }, later(400))).toBe(false);
  });

  it('keeps no more than it needs', () => {
    const heavy = saves(Array.from({ length: 200 }, (_, i) => i));
    expect(heavy.saves).toBe(RULES.minSaves);
    expect(heavy.days).toHaveLength(RULES.minDays);
  });
});
