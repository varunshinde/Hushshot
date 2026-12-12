import type { RecordQuality } from '../lib/settings';

/** What recording may use in this edition and licence. */
export interface RecordCaps {
  maxQuality: RecordQuality;
  fps60: boolean;
  webcam: boolean;
  draw: boolean;
}

export const FREE_RECORD_CAPS: RecordCaps = { maxQuality: '1440p', fps60: false, webcam: false, draw: false };

/** Can Chrome record MP4 (H.264) here? Chrome 126 and newer can. */
export const mp4Supported = (): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4;codecs=avc1');
