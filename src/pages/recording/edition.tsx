import type { RecordingMeta } from '../../record/store';

/** What the recording page shares with edition-specific tools. */
export interface RecordingToolsProps {
  meta: RecordingMeta;
  /** The playable video, once it's ready. */
  blob: Blob | null;
  flash: (text: string, err?: boolean) => void;
}

/** Extra recording-page tools for this edition. The free edition adds none; Hushshot Pro adds GIF export. */
export function RecordingTools(_p: RecordingToolsProps) {
  return null;
}
