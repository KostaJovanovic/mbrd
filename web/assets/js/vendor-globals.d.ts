// Prefixed and Safari-only globals the app feature-detects, all optional.
// Picked up by tsconfig's include, never imported.

interface Window {
  /** Safari's OfflineAudioContext. canvas/waveform.ts, to decode for peaks. */
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
}

interface Navigator {
  /** Safari Audio Session API. ui/clean/sound.ts sets `ambient` so the game's
   * sounds mix with existing audio instead of interrupting it. */
  audioSession?: { type?: string };
}
