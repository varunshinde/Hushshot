import type { Settings } from '../lib/settings';
import { FREE_RECORD_CAPS, type RecordCaps } from './caps';

/**
 * Edition hooks for recording. The free edition records up to 1440p at 30
 * fps as WebM; Hushshot Pro adds larger sizes, 60 fps, MP4, the webcam
 * bubble and drawing on the page here.
 */

export { FREE_RECORD_CAPS, type RecordCaps } from './caps';

export const recordCaps = async (): Promise<RecordCaps> => FREE_RECORD_CAPS;

/** Change the video before it's recorded (Pro: the webcam bubble). Null leaves it as it is. */
export const transformVideo = async (_video: MediaStreamTrack, _settings: Settings, _caps: RecordCaps): Promise<{ track: MediaStreamTrack; cleanup: () => void } | null> => null;

/** Turn drawing on the recorded page on or off (Pro). Returns whether it's now on. */
export const toggleDraw = async (_tabId: number): Promise<boolean> => false;
