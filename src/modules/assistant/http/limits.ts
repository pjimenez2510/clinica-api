/**
 * The size of what the assistant's upload routes accept, read by the module
 * to mount `express.raw` and by the routes that say it (audit B10: these were
 * exported from their controllers for the module to import).
 */

/** AS-186. Two minutes of speech in any format the browser records. */
export const MAX_DICTATION_BYTES = 8 * 1024 * 1024;

/** AS-310. The reading is about a minute; two at most, in any browser format. */
export const MAX_VOICEPRINT_BYTES = 8 * 1024 * 1024;
