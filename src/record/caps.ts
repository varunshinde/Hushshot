import type { RecordQuality } from '../lib/settings';

/** What recording may use in this edition and licence. */
export interface RecordCaps {
  maxQuality: RecordQuality;
  fps60: boolean;
  mp4: boolean;
  webcam: boolean;
  draw: boolean;
}

export const FREE_RECORD_CAPS: RecordCaps = { maxQuality: '1440p', fps60: false, mp4: false, webcam: false, draw: false };
