-- EN-305 (D-306 §8). A correction made to TRY the system, not to correct the
-- record: marked beside its version, which stays as it was. The mark
-- qualifies the correction that REPLACED that version (version n → n+1). It
-- is as insert-only as the version it qualifies; one per version; and only
-- on vital signs, the one history that reads it (EN-306).
CREATE TABLE "record_version_test_mark" (
  "record_version_id" UUID NOT NULL,
  "marked_by" UUID NOT NULL,
  "marked_at" TIMESTAMPTZ(6) NOT NULL,
  "reason" VARCHAR(300) NOT NULL,

  CONSTRAINT "record_version_test_mark_pkey" PRIMARY KEY ("record_version_id"),
  CONSTRAINT "record_version_test_mark_version_fkey" FOREIGN KEY ("record_version_id")
    REFERENCES "record_version"("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "record_version_test_mark_marked_by_fkey" FOREIGN KEY ("marked_by")
    REFERENCES "app_user"("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "record_version_test_mark_reason_present" CHECK ("reason" ~ '\S')
);

CREATE OR REPLACE FUNCTION record_version_test_mark_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'record_version_test_mark is insert-only'
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Una marca de corrección de prueba no se modifica ni se borra.';
END;
$$;

CREATE TRIGGER trg_record_version_test_mark_insert_only
  BEFORE UPDATE OR DELETE ON "record_version_test_mark"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_insert_only();

CREATE TRIGGER trg_record_version_test_mark_no_truncate
  BEFORE TRUNCATE ON "record_version_test_mark"
  FOR EACH STATEMENT
  EXECUTE FUNCTION record_version_test_mark_insert_only();

CREATE OR REPLACE FUNCTION record_version_test_mark_only_vitals()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "record_version"
     WHERE "id" = NEW."record_version_id"
       AND "resource_type" = 'encounter_vitals'
  ) THEN
    RAISE EXCEPTION 'record_version_test_mark only marks encounter_vitals'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'record_version_test_mark_only_vitals',
            HINT = 'Solo se marcan como prueba las correcciones de signos vitales.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_record_version_test_mark_only_vitals
  BEFORE INSERT ON "record_version_test_mark"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_only_vitals();
