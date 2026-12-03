-- EN-323 a EN-326 (D-388 bloque 2, 03-12-2026). Las alergias dichas en la
-- preparación: sin confirmar hasta que las confirma quien prescribe, con quién
-- lo dijo, y «no se pudo preguntar» como hecho de la atención.
--
-- HL7 FHIR AllergyIntolerance: `verificationStatus` (unconfirmed → confirmed)
-- y el *asserter* (quién lo dijo), distinto del *recorder* (`recorded_by`).

CREATE TYPE "allergy_verification_status" AS ENUM ('UNCONFIRMED', 'CONFIRMED');
CREATE TYPE "allergy_informant" AS ENUM ('PATIENT', 'COMPANION');

-- ═══════════════════════════════════════════════════════════════════════════
-- patient_allergy
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE "patient_allergy"
  ADD COLUMN "verification_status" "allergy_verification_status" NOT NULL DEFAULT 'CONFIRMED',
  ADD COLUMN "informant" "allergy_informant",
  ADD COLUMN "confirmed_by" UUID,
  ADD COLUMN "confirmed_at" TIMESTAMPTZ(6);

-- Lo anterior queda confirmado al registrarlo: hasta hoy no había otro estado.
-- Confirmada sin confirmador = la confirmó quien la registró, en ese instante
-- (EN-323: quien tiene `record:write`). Sólo confirmar después nombra a otro.

ALTER TABLE "patient_allergy"
  ADD CONSTRAINT "patient_allergy_confirmed_by_fkey"
    FOREIGN KEY ("confirmed_by") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  -- EN-323. Sin confirmar: dice quién lo dijo y nadie la confirmó.
  -- Confirmada: por quien la registró (sin confirmador) o después, con quién y
  -- cuándo juntos.
  ADD CONSTRAINT "patient_allergy_verification_is_whole" CHECK (
    CASE "verification_status"
      WHEN 'UNCONFIRMED' THEN "informant" IS NOT NULL
                          AND "confirmed_by" IS NULL
                          AND "confirmed_at" IS NULL
      WHEN 'CONFIRMED'   THEN ("confirmed_by" IS NULL) = ("confirmed_at" IS NULL)
    END
  );

CREATE OR REPLACE FUNCTION patient_allergy_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  same_content BOOLEAN;
  same_refutation BOOLEAN;
  same_verification BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."recorded_by" IS NULL THEN
      RAISE EXCEPTION 'patient_allergy must name its author'
        USING ERRCODE = 'check_violation',
              CONSTRAINT = 'patient_allergy_names_its_author';
    END IF;
    RETURN NEW;
  END IF;

  -- Nested and not one `AND`: a statement-level TRUNCATE has no OLD row.
  IF TG_OP = 'UPDATE' THEN
   IF NEW."id" = OLD."id"
     AND NEW."patient_id" = OLD."patient_id"
     AND NEW."recorded_at" = OLD."recorded_at"
     AND NEW."recorded_by" IS NOT DISTINCT FROM OLD."recorded_by"
     AND NEW."informant" IS NOT DISTINCT FROM OLD."informant"
   THEN
    same_content :=
          NEW."substance_concept_id" IS NOT DISTINCT FROM OLD."substance_concept_id"
      AND NEW."substance_text" = OLD."substance_text"
      AND NEW."reaction" IS NOT DISTINCT FROM OLD."reaction"
      AND NEW."criticality" = OLD."criticality";
    same_refutation :=
          NEW."refuted_at" IS NOT DISTINCT FROM OLD."refuted_at"
      AND NEW."refuted_notes" IS NOT DISTINCT FROM OLD."refuted_notes"
      AND NEW."refuted_by" IS NOT DISTINCT FROM OLD."refuted_by";
    same_verification :=
          NEW."verification_status" = OLD."verification_status"
      AND NEW."confirmed_by" IS NOT DISTINCT FROM OLD."confirmed_by"
      AND NEW."confirmed_at" IS NOT DISTINCT FROM OLD."confirmed_at";

    -- EN-325. Confirmar una vigente sin confirmar, una vez y nada más.
    IF OLD."verification_status" = 'UNCONFIRMED'
       AND NEW."verification_status" = 'CONFIRMED'
       AND NEW."confirmed_by" IS NOT NULL
       AND OLD."refuted_at" IS NULL
       AND same_content AND same_refutation THEN
      RETURN NEW;
    END IF;
    -- Refutar una vigente.
    IF OLD."refuted_at" IS NULL AND NEW."refuted_at" IS NOT NULL
       AND same_content AND same_verification THEN
      RETURN NEW;
    END IF;
    -- Reactivar una refutada (el CHECK exige vaciar motivo y autor).
    IF OLD."refuted_at" IS NOT NULL AND NEW."refuted_at" IS NULL
       AND same_content AND same_verification THEN
      RETURN NEW;
    END IF;
    -- Editar lo que dice una vigente.
    IF OLD."refuted_at" IS NULL AND same_refutation AND same_verification THEN
      RETURN NEW;
    END IF;
   END IF;

    RAISE EXCEPTION 'patient_allergy cannot be modified this way: an allergy is edited while active, confirmed once, refuted once or reactivated, and never changes its patient, who recorded it or who said it'
      USING ERRCODE = 'insufficient_privilege',
            HINT = 'EN-224, EN-225, EN-325. La versión anterior la guarda record_version.';
  END IF;

  RAISE EXCEPTION 'patient_allergy is never deleted: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Una alergia no se borra: se refuta, y si fue por error se reactiva.';
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- patient_allergy_absence
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE "patient_allergy_absence"
  ADD COLUMN "verification_status" "allergy_verification_status" NOT NULL DEFAULT 'CONFIRMED',
  ADD COLUMN "informant" "allergy_informant",
  ADD COLUMN "confirmed_by" UUID,
  ADD COLUMN "confirmed_at" TIMESTAMPTZ(6);


ALTER TABLE "patient_allergy_absence"
  ADD CONSTRAINT "patient_allergy_absence_confirmed_by_fkey"
    FOREIGN KEY ("confirmed_by") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "patient_allergy_absence_verification_is_whole" CHECK (
    CASE "verification_status"
      WHEN 'UNCONFIRMED' THEN "informant" IS NOT NULL
                          AND "confirmed_by" IS NULL
                          AND "confirmed_at" IS NULL
      WHEN 'CONFIRMED'   THEN ("confirmed_by" IS NULL) = ("confirmed_at" IS NULL)
    END
  );

CREATE OR REPLACE FUNCTION patient_allergy_absence_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  same_assertion BOOLEAN;
BEGIN
  -- Nested and not one `AND`: a statement-level TRUNCATE has no OLD row.
  IF TG_OP = 'UPDATE' THEN
    same_assertion :=
          NEW."id" = OLD."id"
      AND NEW."patient_id" = OLD."patient_id"
      AND NEW."asserted_by" = OLD."asserted_by"
      AND NEW."asserted_at" = OLD."asserted_at"
      AND NEW."informant" IS NOT DISTINCT FROM OLD."informant";

    -- EN-226. Retirarla, una vez, sin tocar su verificación.
    IF same_assertion
       AND OLD."retracted_at" IS NULL
       AND NEW."retracted_at" IS NOT NULL
       AND NEW."verification_status" = OLD."verification_status"
       AND NEW."confirmed_by" IS NOT DISTINCT FROM OLD."confirmed_by"
       AND NEW."confirmed_at" IS NOT DISTINCT FROM OLD."confirmed_at"
    THEN
      RETURN NEW;
    END IF;

    -- EN-325. Confirmarla, una vez, en pie.
    IF same_assertion
       AND OLD."retracted_at" IS NULL
       AND NEW."retracted_at" IS NULL
       AND NEW."retracted_by" IS NULL
       AND OLD."verification_status" = 'UNCONFIRMED'
       AND NEW."verification_status" = 'CONFIRMED'
       AND NEW."confirmed_by" IS NOT NULL
    THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'patient_allergy_absence cannot be modified: an assertion is only confirmed once or retracted once'
      USING ERRCODE = 'insufficient_privilege',
            HINT = 'EN-226, EN-325. Quién lo afirmó, cuándo y quién lo dijo no cambian.';
  END IF;

  RAISE EXCEPTION
    'patient_allergy_absence is never deleted: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Una afirmación clínica no se borra: se retira.';
END;
$$;

-- Each act archives the row with its own stamp: retracting with who retracted,
-- confirming with who confirmed. The guard admits only one act per UPDATE.
DROP TRIGGER "trg_patient_allergy_absence_record_version" ON "patient_allergy_absence";
CREATE TRIGGER "trg_patient_allergy_absence_record_version"
  BEFORE UPDATE ON "patient_allergy_absence"
  FOR EACH ROW
  WHEN (OLD."confirmed_at" IS NOT DISTINCT FROM NEW."confirmed_at")
  EXECUTE FUNCTION record_version_archive('retracted_by', 'retracted_at', 'id');
CREATE TRIGGER "trg_patient_allergy_absence_record_version_confirmed"
  BEFORE UPDATE ON "patient_allergy_absence"
  FOR EACH ROW
  WHEN (OLD."confirmed_at" IS DISTINCT FROM NEW."confirmed_at")
  EXECUTE FUNCTION record_version_archive('confirmed_by', 'confirmed_at', 'id');

-- ═══════════════════════════════════════════════════════════════════════════
-- encounter_allergy_inquiry — EN-326, D-391: «no se pudo preguntar»
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Un hecho de esta atención, no de la ficha: en la consulta siguiente la ficha
-- vuelve a ser «no se preguntó». Uno por atención, sólo inserción.

CREATE TABLE "encounter_allergy_inquiry" (
  "encounter_id" UUID NOT NULL,
  "recorded_by"  UUID NOT NULL,
  "recorded_at"  TIMESTAMPTZ(6) NOT NULL,
  "reason"       VARCHAR(240),

  CONSTRAINT "encounter_allergy_inquiry_pkey" PRIMARY KEY ("encounter_id"),
  CONSTRAINT "encounter_allergy_inquiry_encounter_id_fkey"
    FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "encounter_allergy_inquiry_recorded_by_fkey"
    FOREIGN KEY ("recorded_by") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "encounter_allergy_inquiry_reason_not_blank" CHECK (
    "reason" IS NULL OR btrim("reason") <> ''
  )
);

CREATE OR REPLACE FUNCTION encounter_allergy_inquiry_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'encounter_allergy_inquiry is insert-only: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'EN-326. «No se pudo preguntar» queda como se dijo.';
END;
$$;

CREATE TRIGGER "trg_encounter_allergy_inquiry_insert_only"
  BEFORE UPDATE OR DELETE ON "encounter_allergy_inquiry"
  FOR EACH ROW
  EXECUTE FUNCTION encounter_allergy_inquiry_insert_only();
CREATE TRIGGER "trg_encounter_allergy_inquiry_no_truncate"
  BEFORE TRUNCATE ON "encounter_allergy_inquiry"
  FOR EACH STATEMENT
  EXECUTE FUNCTION encounter_allergy_inquiry_insert_only();
