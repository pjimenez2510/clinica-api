-- listening_audio
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: ver scripts/new-migration.mts.
--
-- ADR-014 E1 (AS-053, AS-575 to AS-580, D-336 §1). The temporary audio of the
-- listening lives encrypted in a bucket of its own, NOT in this database: its
-- backups would keep it and it could no longer be erased. Here only:
--   - `listening_audio_chunk`: one row per chunk in the bucket —where it is
--     on the clock of the listening— written BEFORE the object, so there is
--     never an object without its row (the bucket's one-day rule is the net
--     below). An erasure that could not finish leaves the row marked with its
--     reason and instant (AS-579), and the sweep takes it (AS-578).
--   - `listening_audio_event`: who stored and erased what, why and how many
--     milliseconds (AS-580). Evidence: INSERT is the only way in.
-- No column is binary (AS-053).

CREATE TABLE "listening_audio_chunk" (
  "id"                 UUID           NOT NULL DEFAULT uuidv7(),
  "encounter_id"       UUID           NOT NULL,
  "scope"              VARCHAR(16)    NOT NULL,
  "start_ms"           INTEGER        NOT NULL,
  "end_ms"             INTEGER        NOT NULL,
  "stored_at"          TIMESTAMPTZ(6) NOT NULL,
  "erase_reason"       VARCHAR(32),
  "erase_requested_at" TIMESTAMPTZ(6),
  -- AS-580. Who asked for the erasure; NULL for the sweep. The trail writes
  -- this one, not whoever happens to finish the erasure (review I2).
  "erase_requested_by" UUID,
  CONSTRAINT "listening_audio_chunk_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "listening_audio_chunk_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "listening_audio_chunk_erase_requested_by_fkey" FOREIGN KEY ("erase_requested_by")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "listening_audio_chunk_scope"
    CHECK ("scope" IN ('CONSULTATION', 'PREPARATION')),
  -- AS-575. A chunk is at most 30 s of audio, on the clock of the listening.
  CONSTRAINT "listening_audio_chunk_span"
    CHECK ("start_ms" >= 0 AND "end_ms" > "start_ms" AND "end_ms" - "start_ms" <= 30000),
  -- AS-579. A pending erasure says why and since when, both or neither.
  CONSTRAINT "listening_audio_chunk_erasure_whole"
    CHECK (("erase_reason" IS NULL) = ("erase_requested_at" IS NULL)),
  -- Nobody asks for an erasure that was not requested.
  CONSTRAINT "listening_audio_chunk_requester_with_erasure"
    CHECK ("erase_requested_by" IS NULL OR "erase_reason" IS NOT NULL),
  -- AS-575. The same audio is kept once: two chunks of a listening never
  -- overlap on its clock, not even after a restart that resends from the
  -- clock written down five seconds before (clinical review M5).
  CONSTRAINT "listening_audio_chunk_no_overlap" EXCLUDE USING gist (
    "encounter_id" WITH =,
    "scope" WITH =,
    int4range("start_ms", "end_ms") WITH &&
  ),
  CONSTRAINT "listening_audio_chunk_erasure_reason"
    CHECK ("erase_reason" IS NULL OR "erase_reason" IN (
      'listening-stopped', 'attention-closed', 'authorization-revoked',
      'assistant-off', 'listening-discarded', 'transcripts-erased',
      'transcript-final', 'expired', 'store-failed'))
);

CREATE UNIQUE INDEX "listening_audio_chunk_once"
  ON "listening_audio_chunk" ("encounter_id", "scope", "start_ms");

CREATE INDEX "listening_audio_chunk_stored_at_idx"
  ON "listening_audio_chunk" ("stored_at");

CREATE TABLE "listening_audio_event" (
  "id"           UUID           NOT NULL DEFAULT uuidv7(),
  "encounter_id" UUID           NOT NULL,
  "scope"        VARCHAR(16)    NOT NULL,
  "action"       VARCHAR(8)     NOT NULL,
  "reason"       VARCHAR(32),
  "audio_ms"     INTEGER        NOT NULL,
  "actor_id"     UUID,
  "occurred_at"  TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "listening_audio_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "listening_audio_event_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "listening_audio_event_actor_id_fkey" FOREIGN KEY ("actor_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "listening_audio_event_scope"
    CHECK ("scope" IN ('CONSULTATION', 'PREPARATION')),
  CONSTRAINT "listening_audio_event_action"
    CHECK ("action" IN ('STORED', 'ERASED')),
  -- An erasure says why, with the codes of the chunk; a storing does not.
  CONSTRAINT "listening_audio_event_reason"
    CHECK (
      ("action" = 'STORED' AND "reason" IS NULL)
      -- `IN` alone lets a NULL through: it must be said.
      OR ("action" = 'ERASED' AND "reason" IS NOT NULL AND "reason" IN (
        'listening-stopped', 'attention-closed', 'authorization-revoked',
        'assistant-off', 'listening-discarded', 'transcripts-erased',
        'transcript-final', 'expired', 'store-failed'))),
  CONSTRAINT "listening_audio_event_audio_ms" CHECK ("audio_ms" >= 0)
);

CREATE INDEX "listening_audio_event_encounter_id_occurred_at_idx"
  ON "listening_audio_event" ("encounter_id", "occurred_at");

-- AS-580. The trail of the audio is not rewritten nor erased in turn.
CREATE FUNCTION listening_audio_event_is_kept()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'listening_audio_event_is_kept: % of the audio''s trail is refused', TG_OP
    USING ERRCODE = 'check_violation',
          CONSTRAINT = 'listening_audio_event_is_kept';
END;
$$;

CREATE TRIGGER "listening_audio_event_is_kept"
  BEFORE UPDATE OR DELETE ON "listening_audio_event"
  FOR EACH ROW EXECUTE FUNCTION listening_audio_event_is_kept();

CREATE TRIGGER "listening_audio_event_is_kept_truncate"
  BEFORE TRUNCATE ON "listening_audio_event"
  FOR EACH STATEMENT EXECUTE FUNCTION listening_audio_event_is_kept();
