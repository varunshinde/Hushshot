import type { RecordQuality, Settings } from '../lib/settings';

/**
 * Edition hooks for recording. This is the free edition: up to 1440p at
 * 30 fps, WebM, no webcam and no drawing. Hushshot Pro replaces this file.
 */
export interface RecordCaps {
  maxQuality: RecordQuality;
  fps60: boolean;
  mp4: boolean;
  webcam: boolean;
  draw: boolean;
}

export const FREE_RECORD_CAPS: RecordCaps = { maxQuality: '1440p', fps60: false, mp4: false, webcam: false, draw: false };

/** What this browser's licence allows. Runs where chrome.storage is available (not the offscreen page). */
export const recordCaps = async (): Promise<RecordCaps> => FREE_RECORD_CAPS;

/** A chance to change the video before it's recorded (Pro: the webcam bubble). null keeps it as it is. */
export const transformVideo = async (
  _video: MediaStreamTrack,
  _settings: Settings,
  _caps: RecordCaps,
): Promise<{ track: MediaStreamTrack; cleanup: () => void } | null> => null;
