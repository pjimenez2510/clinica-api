/**
 * The size of what the listening's upload route accepts, read by the module
 * to mount `express.raw` (audit B10, as `assistant/http/limits.ts`).
 */

/** AS-310. The reading is about a minute; two at most, in any browser format. */
export const MAX_VOICEPRINT_BYTES = 8 * 1024 * 1024;
