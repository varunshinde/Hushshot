import { useEffect, useState } from 'preact/hooks';
import { t } from '../../i18n/t';

/** Opened only when the user clicks it; Hushshot itself never contacts the website. */
export const PRIVACY_URL = 'https://hushshot.app/privacy.html';

const KEY = 'privacySeen';

/** Whether to show the one-time privacy note. `show` is undefined until that's known. */
export function usePrivacyNote(): { show: boolean | undefined; dismiss: () => void } {
  const [show, setShow] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    chrome.storage.local.get(KEY).then((r) => setShow(!r[KEY]));
    // Read in one place, gone everywhere.
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && KEY in changes) setShow(!changes[KEY].newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
  return { show, dismiss: () => void chrome.storage.local.set({ [KEY]: true }) };
}

/** What Hushshot stores and where, shown until the user closes it. */
export const PrivacyNote = ({ onDone }: { onDone: () => void }) => (
  <section class="notice info privacy-note" aria-label={t('privacy.title')}>
    <p>
      <b>{t('privacy.title')}</b>
      <br />
      {t('privacy.body')}
    </p>
    <span class="row">
      <button onClick={onDone}>{t('popup.tips.ok')}</button>
      <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
        {t('privacy.policy')}
      </a>
    </span>
  </section>
);
