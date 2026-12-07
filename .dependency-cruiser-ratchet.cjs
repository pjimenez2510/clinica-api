/**
 * THE RATCHET OF `.dependency-cruiser.cjs` (chore/guardas-arquitectura,
 * 23-11-2026): the violations that exist today, each pair written out.
 *
 * Read by the config — so what is listed here does not fail `arch:check` —
 * and by `src/shared/spec/dependency-ratchet.spec.ts`, which demands that each
 * list is EXACTLY what the code does today: a new pair fails `arch:check`, and
 * a pair that disappeared fails the spec until its line is deleted. The lists
 * only shrink.
 */

/**
 * Who imports a `*.controller.ts` without being a `*.module.ts` (ADR-008
 * amendment of 23-11, rules 1 and 5; audit B1/B10): HTTP utilities and mappers
 * exported from a controller. [importer, controller]. Emptied by
 * refactor/kernel-y-http (23-11-2026): kept so a new pair fails.
 */
const CONTROLLER_IMPORTS = [];

module.exports = {
  CONTROLLER_IMPORTS,
};
