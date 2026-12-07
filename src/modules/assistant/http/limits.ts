/**
 * The size of what the assistant's upload routes accept, read by the module
 * to mount `express.raw` and by the routes that say it (audit B10: these were
 * exported from their controllers for the module to import).
 */

/** AS-186. Two minutes of speech in any format the browser records. */
export const MAX_DICTATION_BYTES = 8 * 1024 * 1024;
