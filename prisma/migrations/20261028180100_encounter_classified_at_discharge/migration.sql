-- encounter_classified_at_discharge
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- Después: pnpm migrations:check && pnpm db:deploy

-- ═══════════════════════════════════════════════════════════════════════════
-- EN-313 (D-306 §3, D-307 §10): THE ATTENTION OPENS WITHOUT BEING CLASSIFIED
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Nursing opens the attention to prepare the patient, and «primera vez o
-- subsecuente» (EN-007) and «prevención o morbilidad» are the doctor's to
-- answer. They stop being asked at the opening and are confirmed at the
-- signature that discharges. Until then they are empty — which is the truth:
-- nobody has said yet.
--
-- WHAT THIS MIGRATION GUARANTEES:
--   · `visitSequence` and `careModality` admit NULL on a live attention.
--   · `encounter_discharge_is_classified`: an attention `DISCHARGED` or
--     `COMPLETED` has both. The RDACAA counts every discharged consultation
--     in them; one without them is a row the Ministry rejects months later.
--     DISCONTINUED, ENTERED_IN_ERROR and ON_HOLD are exempt, as they are from
--     the discharge condition: nothing clinical concluded.
--   · CLASSIFYING FOR THE FIRST TIME IS NOT A CORRECTION. The two triggers of
--     `encounter_coding_after_discharge` (as rebuilt by `encounter_care_place`)
--     fired on any change of those columns, so the signature filling an empty
--     column would have demanded a correction stamp and archived the empty
--     attention in `record_version` — every attention would read «corregida»
--     by its own doctor. They now fire only when a column that HAD a value
--     changes. Changing a stated value is still a correction (EN-215), stamped
--     and versioned exactly as before; `care_place` and `medico_del_barrio`
--     are never NULL, so their condition is unchanged.
--
-- WHAT IT DOES NOT GUARANTEE: which values are right. EN-185 proposes the
-- sequence and the principal diagnosis the modality (EN-186); the doctor
-- confirms. The service refuses the signature with
-- `VISIT_CLASSIFICATION_REQUIRED` per field before this check is reached.
--
-- ROWS THAT ALREADY EXIST: every one has both columns (they were NOT NULL),
-- so the CHECK is added valid and dropping NOT NULL rewrites nothing.

BEGIN;

ALTER TABLE "encounter"
  ALTER COLUMN "visitSequence" DROP NOT NULL,
  ALTER COLUMN "careModality" DROP NOT NULL;

ALTER TABLE "encounter"
  ADD CONSTRAINT "encounter_discharge_is_classified" CHECK (
    "status" NOT IN ('DISCHARGED', 'COMPLETED')
    OR ("visitSequence" IS NOT NULL AND "careModality" IS NOT NULL)
  );

-- ── First classification is not a correction ───────────────────────────────
-- Same functions, same columns; only the WHEN changes for the two nullable
-- ones: `OLD IS NOT NULL AND OLD IS DISTINCT FROM NEW`. Emptying a stated
-- value (value → NULL) still counts as a correction, and the API never sends
-- it; on a discharged attention the CHECK above refuses it anyway.
DROP TRIGGER "trg_encounter_coding_correction_admits" ON "encounter";
DROP TRIGGER "trg_encounter_record_version" ON "encounter";

CREATE TRIGGER "trg_encounter_coding_correction_admits"
  BEFORE UPDATE OF "careModality", "visitSequence", "care_place", "medico_del_barrio" ON "encounter"
  FOR EACH ROW
  WHEN ((OLD."careModality" IS NOT NULL AND OLD."careModality" IS DISTINCT FROM NEW."careModality")
        OR (OLD."visitSequence" IS NOT NULL AND OLD."visitSequence" IS DISTINCT FROM NEW."visitSequence")
        OR OLD."care_place" IS DISTINCT FROM NEW."care_place"
        OR OLD."medico_del_barrio" IS DISTINCT FROM NEW."medico_del_barrio")
  EXECUTE FUNCTION encounter_coding_correction_admits();

CREATE TRIGGER "trg_encounter_record_version"
  BEFORE UPDATE OF "careModality", "visitSequence", "care_place", "medico_del_barrio" ON "encounter"
  FOR EACH ROW
  WHEN ((OLD."careModality" IS NOT NULL AND OLD."careModality" IS DISTINCT FROM NEW."careModality")
        OR (OLD."visitSequence" IS NOT NULL AND OLD."visitSequence" IS DISTINCT FROM NEW."visitSequence")
        OR OLD."care_place" IS DISTINCT FROM NEW."care_place"
        OR OLD."medico_del_barrio" IS DISTINCT FROM NEW."medico_del_barrio")
  EXECUTE FUNCTION record_version_archive('corrected_by_id', 'corrected_at', 'id');

COMMIT;
