-- listening_whole_pass
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- AS-634 to AS-638 (D-413, ADR-014 §10). At «Detener», clinica-ai makes the
-- transcript of the run again over its whole audio (C6) and it replaces the
-- words the final pass confirmed while listening. What the table keeps, per
-- listening, of its last run:
--   - `run_from_ms`: where the run began on the clock of the listening (0, or
--     where it was resumed after a completed pass): the words the whole pass
--     replaces start there.
--   - `whole_state`: PREPARING (asked, its audio kept), READY (replaced),
--     FAILED (the final pass's words stay, and why in `whole_reason`); null:
--     not asked (the switch off, the run incomplete, or still listening).
--   - `whole_from_ms`/`whole_until_ms`: the run it is about. A later run
--     (resumed) is not the one its answer replaces.

ALTER TABLE "listening_final_pass"
  ADD COLUMN "run_from_ms"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "whole_state"    VARCHAR(16),
  ADD COLUMN "whole_reason"   VARCHAR(32),
  ADD COLUMN "whole_from_ms"  INTEGER,
  ADD COLUMN "whole_until_ms" INTEGER,
  -- NULL is meant here (not asked): spelt out, not left to `IN`.
  ADD CONSTRAINT "listening_final_pass_whole_state"
    CHECK ("whole_state" IS NULL OR "whole_state" IN ('PREPARING', 'READY', 'FAILED')),
  ADD CONSTRAINT "listening_final_pass_whole_reason"
    CHECK ("whole_reason" IS NULL OR "whole_reason" IN (
      'service-unavailable', 'attention-closed', 'revoked', 'assistant-off',
      'listening-resumed', 'audio-missing')),
  -- AS-636. A reason when it failed, and only then (COALESCE: a NULL state
  -- must not pass by comparing NULL).
  ADD CONSTRAINT "listening_final_pass_whole_failed_says_why"
    CHECK ((COALESCE("whole_state", '') = 'FAILED') = ("whole_reason" IS NOT NULL)),
  -- AS-634. A state is always about a run, and the run is not backwards.
  ADD CONSTRAINT "listening_final_pass_whole_run"
    CHECK (("whole_state" IS NULL) = ("whole_from_ms" IS NULL)
           AND ("whole_state" IS NULL) = ("whole_until_ms" IS NULL)
           AND COALESCE("whole_from_ms" <= "whole_until_ms", TRUE)
           AND 0 <= "run_from_ms");

-- AS-635. A word is added while its listening's final pass is not DONE —the
-- words it confirms— or, DONE, only while its run is being replaced by the
-- whole pass. A listening without progress is not judged here (AS-584 keeps
-- its words with the progress in one transaction).
CREATE FUNCTION transcript_word_added_while_owed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "listening_final_pass" AS p
    WHERE p."encounter_id" = NEW."encounter_id"
      AND p."scope" = NEW."scope"
      AND p."phase" = 'DONE'
      AND p."whole_state" IS DISTINCT FROM 'PREPARING') THEN
    RAISE EXCEPTION 'transcript_word_added_while_owed: the run is done'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'transcript_word_added_while_owed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "transcript_word_added_while_owed"
  BEFORE INSERT ON "transcript_word"
  FOR EACH ROW EXECUTE FUNCTION transcript_word_added_while_owed();
