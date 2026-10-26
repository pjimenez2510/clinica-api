-- transcript_erasure
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- AS-520 to AS-525 (D-294 §3). The day the evaluation with real patients
-- closes, administration erases at once what was kept of the conversation
-- of a site — `transcript_segment` and `ai_exchange` — without waiting for
-- the purge of AS-015 and AS-057.
--
-- What is kept of each erasure, and nothing else (AS-523):
--   - `transcript_erasure`: who, when (the application's clock), the site
--     (NULL = every site, AS-521) and how much: attentions, phrases and
--     exchanges. Numbers only: no text of the conversation.
--   - `transcript_erasure_encounter`: one row per attention touched, so its
--     consultation and preparation can say «La transcripción se borró el …»
--     (AS-525, AS-528).
--
-- Both are evidence: UPDATE, DELETE and TRUNCATE are refused, as in
-- `agenda_status_history_immutable`. INSERT is the only way in. The foreign
-- keys are RESTRICT, so deleting a site, an account or an attention cannot
-- take the trail with it.

CREATE TABLE "transcript_erasure" (
  "id"         UUID         NOT NULL DEFAULT uuidv7(),
  "site_id"    UUID,
  "erased_by"  UUID         NOT NULL,
  "erased_at"  TIMESTAMPTZ(6) NOT NULL,
  "encounters" INTEGER      NOT NULL,
  "segments"   INTEGER      NOT NULL,
  "exchanges"  INTEGER      NOT NULL,
  CONSTRAINT "transcript_erasure_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transcript_erasure_site_id_fkey" FOREIGN KEY ("site_id")
    REFERENCES "site" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "transcript_erasure_erased_by_fkey" FOREIGN KEY ("erased_by")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "transcript_erasure_counts_non_negative"
    CHECK ("encounters" >= 0 AND "segments" >= 0 AND "exchanges" >= 0)
);

CREATE INDEX "transcript_erasure_site_erased_at_idx"
  ON "transcript_erasure" ("site_id", "erased_at" DESC);

CREATE TABLE "transcript_erasure_encounter" (
  "erasure_id"   UUID NOT NULL,
  "encounter_id" UUID NOT NULL,
  CONSTRAINT "transcript_erasure_encounter_pkey" PRIMARY KEY ("erasure_id", "encounter_id"),
  CONSTRAINT "transcript_erasure_encounter_erasure_id_fkey" FOREIGN KEY ("erasure_id")
    REFERENCES "transcript_erasure" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "transcript_erasure_encounter_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "transcript_erasure_encounter_encounter_id_idx"
  ON "transcript_erasure_encounter" ("encounter_id");

-- AS-523. The trail of an erasure is not rewritten nor erased in turn.
CREATE FUNCTION transcript_erasure_is_kept()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'transcript_erasure_is_kept: % of an erasure''s trail is refused', TG_OP
    USING ERRCODE = 'check_violation',
          CONSTRAINT = 'transcript_erasure_is_kept';
END;
$$;

CREATE TRIGGER "transcript_erasure_is_kept"
  BEFORE UPDATE OR DELETE ON "transcript_erasure"
  FOR EACH ROW EXECUTE FUNCTION transcript_erasure_is_kept();

CREATE TRIGGER "transcript_erasure_is_kept_truncate"
  BEFORE TRUNCATE ON "transcript_erasure"
  FOR EACH STATEMENT EXECUTE FUNCTION transcript_erasure_is_kept();

CREATE TRIGGER "transcript_erasure_encounter_is_kept"
  BEFORE UPDATE OR DELETE ON "transcript_erasure_encounter"
  FOR EACH ROW EXECUTE FUNCTION transcript_erasure_is_kept();

CREATE TRIGGER "transcript_erasure_encounter_is_kept_truncate"
  BEFORE TRUNCATE ON "transcript_erasure_encounter"
  FOR EACH STATEMENT EXECUTE FUNCTION transcript_erasure_is_kept();
