-- patient_instructions
--
-- AS-405 to AS-410 (E22, D-270 §6). The sheet the patient takes home: one per
-- attention, the four sections the physician writes and, once handed over,
-- the sheet exactly as it was delivered. The medicines are NOT columns of
-- their own: they are the issued receta's, read when the sheet is shown
-- (AS-406), and frozen inside `delivered` when it is handed over (AS-410).

CREATE TABLE "patient_instructions" (
  "id"              UUID           NOT NULL DEFAULT uuidv7(),
  "encounter_id"    UUID           NOT NULL,
  "condition"       TEXT           NOT NULL DEFAULT '',
  "avoid"           TEXT           NOT NULL DEFAULT '',
  "warning_signs"   TEXT           NOT NULL DEFAULT '',
  "return_when"     TEXT           NOT NULL DEFAULT '',
  -- AS-408. Each write moves it on; a write naming another is refused.
  "revision"        INTEGER        NOT NULL DEFAULT 1,
  "edited_by_id"    UUID           NOT NULL,
  "edited_at"       TIMESTAMPTZ(6) NOT NULL,
  -- AS-410. The sheet as delivered: the four sections, the medicines and the
  -- readability of that instant. Who and when, or none of the three.
  "delivered"       JSONB,
  "delivered_by_id" UUID,
  "delivered_at"    TIMESTAMPTZ(6),
  CONSTRAINT "patient_instructions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "patient_instructions_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_instructions_edited_by_id_fkey" FOREIGN KEY ("edited_by_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_instructions_delivered_by_id_fkey" FOREIGN KEY ("delivered_by_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "patient_instructions_revision_positive" CHECK ("revision" >= 1),
  -- AS-408. Up to 2000 characters a section.
  CONSTRAINT "patient_instructions_sections_bounded"
    CHECK (char_length("condition") <= 2000
           AND char_length("avoid") <= 2000
           AND char_length("warning_signs") <= 2000
           AND char_length("return_when") <= 2000),
  -- AS-410. Spelled out for each column: a NULL compared with `=` would pass.
  CONSTRAINT "patient_instructions_delivery_whole"
    CHECK (("delivered" IS NULL AND "delivered_by_id" IS NULL AND "delivered_at" IS NULL)
           OR ("delivered" IS NOT NULL AND "delivered_by_id" IS NOT NULL AND "delivered_at" IS NOT NULL
               AND jsonb_typeof("delivered") = 'object'))
);

-- AS-405. One sheet per attention.
CREATE UNIQUE INDEX "patient_instructions_encounter_id_key"
  ON "patient_instructions" ("encounter_id");

-- AS-408, AS-410. Every earlier version is kept, archived by its attention
-- like the other rows of an attention (EN-210), so the chart's export and the
-- versions of the encounter reach it.
CREATE TRIGGER "trg_patient_instructions_record_version"
  BEFORE UPDATE ON "patient_instructions"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_archive('edited_by_id', 'edited_at', 'encounter_id');

-- What was said to the patient in writing is not deleted (D-273 §3).
CREATE OR REPLACE FUNCTION patient_instructions_is_kept()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'patient_instructions_is_kept: the sheet of an attention is never deleted'
    USING ERRCODE = 'check_violation',
          CONSTRAINT = 'patient_instructions_is_kept';
END;
$$;

CREATE TRIGGER "trg_patient_instructions_is_kept"
  BEFORE DELETE ON "patient_instructions"
  FOR EACH ROW EXECUTE FUNCTION patient_instructions_is_kept();

-- AS-410. The sheet's PDF is a document kind composed on demand, never filed:
-- like the summary and the 053, no `document_render` row can be of it (it has
-- no subject column, and `document_render_one_subject` refuses one without).
ALTER TYPE "document_kind" ADD VALUE 'PATIENT_INSTRUCTIONS';
