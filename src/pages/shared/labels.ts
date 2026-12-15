import { t } from '../../i18n/t';
import type { Quality } from '../../lib/settings';

/** "Sharp (2×)" */
export const qualityLabel = (q: Quality): string => t(`quality.${q}` as 'quality.1');
/** "Sharp" */
export const qualityName = (q: Quality): string => t(`quality.${q}.short` as 'quality.1.short');
