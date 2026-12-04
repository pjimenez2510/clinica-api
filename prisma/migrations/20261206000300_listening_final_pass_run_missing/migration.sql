-- AS-646 (ADR-017; clinical review I1). Why the LAST run left something
-- unheard, apart from `missing_reason`, which says it of the whole listening
-- and stays (AS-587, `listening_final_pass_keeps_its_reason`). Read alone, a
-- run revoked once left every later run of the listening unsettled —nothing
-- proposed, «Preparando…» for ever— and without its whole pass.

ALTER TABLE "listening_final_pass"
  ADD COLUMN "run_missing_reason" VARCHAR(32),
  -- NULL is meant here (nothing missing in the run): spelt out, not left to `IN`.
  ADD CONSTRAINT "listening_final_pass_run_missing_reason"
    CHECK ("run_missing_reason" IS NULL OR "run_missing_reason" IN (
      'audio-missing', 'final-pass-refused', 'authorization-revoked',
      'attention-closed', 'assistant-off', 'listening-discarded'));

-- The progress kept before this: its last run is the only one known.
UPDATE "listening_final_pass" SET "run_missing_reason" = "missing_reason";
