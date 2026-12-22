import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n/t';
import { claimAsk, noteError, noteSave, openReportPage, openReviewPage, reviewDone } from '../../lib/review';

/** Long enough to see that the file was saved. */
const DELAY = 1800;

/**
 * Asks for a rating after a save, when the rules in lib/review.ts say it's a good moment.
 * `blocked` is read just before asking: true while the user is in the middle of something.
 */
export function useReview(blocked: () => boolean) {
  const [open, setOpen] = useState(false);
  const latest = useRef(blocked);
  latest.current = blocked;
  const saved = () => {
    noteSave()
      .then((due) => {
        if (!due) return;
        setTimeout(async () => {
          if (document.hidden || latest.current()) return;
          if (await claimAsk()) setOpen(true);
        }, DELAY);
      })
      .catch(() => {});
  };
  return { open, saved, failed: () => void noteError().catch(() => {}), close: () => setOpen(false) };
}

const Star = ({ on }: { on: boolean }) => (
  <svg width="36" height="36" viewBox="0 0 24 24" aria-hidden="true" class={on ? 'on' : ''}>
    <path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.45 6.2 20.5l1.1-6.47L2.6 9.45l6.5-.95z" />
  </svg>
);

/** The rating pop-up. Four or five stars open the store's review page; fewer also offer help, next to the same link. */
export function ReviewPrompt({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [over, setOver] = useState(0);
  const [picked, setPicked] = useState(0);
  useEffect(() => {
    ref.current?.showModal();
    // Not on the first star: that would look like a rating, and Enter would send it.
    ref.current?.focus();
  }, []);
  const pick = (n: number) => {
    if (n >= 4) {
      openReviewPage();
      onClose();
      return;
    }
    setPicked(n);
    void reviewDone().catch(() => {});
  };
  const go = (open: () => void) => () => (open(), onClose());
  const low = picked > 0;
  return (
    <dialog
      ref={ref}
      class="review"
      tabIndex={-1}
      aria-labelledby="review-title"
      aria-describedby="review-body"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div class="review-in">
        <img src="/icons/icon-128.png" width="56" height="56" alt="" />
        <h2 id="review-title">{t(low ? 'review.low.title' : 'review.title')}</h2>
        <p id="review-body">{t(low ? 'review.low.body' : 'review.body')}</p>
        <div class="stars" role="group" aria-label={t('review.stars.label')} onMouseLeave={() => setOver(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={t('review.stars', { count: n })}
              aria-pressed={low ? picked === n : undefined}
              onMouseEnter={() => setOver(n)}
              onFocus={() => setOver(n)}
              onBlur={() => setOver(0)}
              onClick={() => pick(n)}
            >
              <Star on={n <= (over || picked)} />
            </button>
          ))}
        </div>
        {low && (
          <div class="review-low">
            <button class="big" onClick={go(openReportPage)}>
              {t('review.report')}
            </button>
            <button class="big" onClick={go(openReviewPage)}>
              {t('review.store')}
            </button>
          </div>
        )}
        <button class="review-later" onClick={onClose}>
          {t(low ? 'review.close' : 'review.later')}
        </button>
      </div>
    </dialog>
  );
}
