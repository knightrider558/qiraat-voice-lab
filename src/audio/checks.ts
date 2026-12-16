// Import checks, kept free of browser-only imports so they can be unit-tested.

/** Limits for an imported recording: what a browser tab can decode and analyse comfortably. */
export const IMPORT_LIMITS = { maxBytes: 1024 ** 3, maxSec: 60 * 60, minSec: 0.5 };
const MEDIA_EXT = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|webm|weba|mp4|m4v|mov|mkv|3gp|caf|aif|aiff)$/i;

/** Checks a file before it is read: an audio or video type (or extension), not empty, not too large. Returns a message, or null. */
export function checkMediaFile(f: { name: string; type: string; size: number }): string | null {
  if (!f.size) return 'This file is empty.';
  if (f.size > IMPORT_LIMITS.maxBytes) return `This file is ${(f.size / 1024 ** 3).toFixed(1)} GB; files up to 1 GB can be analysed in the browser. Trim the recording or export just its audio.`;
  if (!/^(audio|video)\//.test(f.type) && !MEDIA_EXT.test(f.name)) return `“${f.name}” does not look like an audio or video file. Choose MP3, WAV, M4A/AAC, OGG/Opus, FLAC, MP4, MOV or WebM.`;
  return null;
}
/** Checks decoded audio: long enough, not longer than the limit, and not silent. Returns a message, or null. */
export function checkDecoded(samples: Float32Array, duration: number): string | null {
  if (duration < IMPORT_LIMITS.minSec) return 'This recording is too short to analyse (under half a second).';
  if (duration > IMPORT_LIMITS.maxSec) return `This recording lasts ${Math.round(duration / 60)} minutes; recordings up to 60 minutes can be analysed. Trim it to the passage you want to learn.`;
  let peak = 0; for (let i = 0; i < samples.length; i += 7) { const a = Math.abs(samples[i]); if (a > peak) peak = a; }
  return peak < 1e-4 ? 'The audio track of this file is silent.' : null;
}
