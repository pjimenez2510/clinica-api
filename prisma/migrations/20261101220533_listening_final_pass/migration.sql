-- listening_final_pass
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: ver scripts/new-migration.mts.
--
-- ADR-014 E4a (AS-581 to AS-588). The API asks clinica-ai's final pass
-- (CAI-036) over the temporary audio of the listening and keeps what it
-- confirms:
--   - `listening_final_pass`: how far one listening (attention and scope) is
--     confirmed, where the audio of the next request starts, how far there
--     is audio heard, whether the closing pass is still owed, and why
--     something could not be heard again. No audio and no text (AS-053): the
--     context sent back is read from the words.
--   - `transcript_word`: the confirmed words, on the clock of the listening,
--     in order, never rewritten (AS-052). Who said each one is E4b's: the
--     column stays empty until then.

CREATE TABLE "listening_final_pass" (
  "encounter_id"       UUID           NOT NULL,
  "scope"              VARCHAR(16)    NOT NULL,
  -- OPEN: the listening goes on. CLOSING: stopped, the closing pass is owed
  -- (AS-583, AS-585). DONE: nothing more is asked until audio comes again.
  "phase"              VARCHAR(16)    NOT NULL,
  "confirmed_until_ms" INTEGER        NOT NULL,
  "resume_from_ms"     INTEGER        NOT NULL,
  "heard_until_ms"     INTEGER        NOT NULL,
  -- AS-586, AS-587. Why part of it could not be heard again; once said, kept.
  "missing_reason"     VARCHAR(32),
  -- The application's clock, never `now()`.
  "updated_at"         TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "listening_final_pass_pkey" PRIMARY KEY ("encounter_id", "scope"),
  CONSTRAINT "listening_final_pass_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "listening_final_pass_scope"
    CHECK ("scope" IN ('CONSULTATION', 'PREPARATION')),
  CONSTRAINT "listening_final_pass_phase"
    CHECK ("phase" IN ('OPEN', 'CLOSING', 'DONE')),
  -- AS-584. The next request starts at or before what is confirmed, and
  -- nothing is confirmed past what was heard.
  CONSTRAINT "listening_final_pass_progress"
    CHECK (0 <= "resume_from_ms"
           AND "resume_from_ms" <= "confirmed_until_ms"
           AND "confirmed_until_ms" <= "heard_until_ms"),
  CONSTRAINT "listening_final_pass_missing_reason"
    CHECK ("missing_reason" IS NULL OR "missing_reason" IN (
      'audio-missing', 'final-pass-refused', 'authorization-revoked',
      'attention-closed', 'assistant-off', 'listening-discarded'))
);

-- AS-587. What could not be heard again stays said: a later run of the same
-- listening does not make the earlier one complete.
CREATE FUNCTION listening_final_pass_keeps_its_reason()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."missing_reason" IS NOT NULL
     AND NEW."missing_reason" IS DISTINCT FROM OLD."missing_reason" THEN
    RAISE EXCEPTION 'listening_final_pass_keeps_its_reason: what was missing stays said'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'listening_final_pass_keeps_its_reason';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "listening_final_pass_keeps_its_reason"
  BEFORE UPDATE ON "listening_final_pass"
  FOR EACH ROW EXECUTE FUNCTION listening_final_pass_keeps_its_reason();

CREATE TABLE "transcript_word" (
  "id"           UUID           NOT NULL DEFAULT uuidv7(),
  "encounter_id" UUID           NOT NULL,
  "scope"        VARCHAR(16)    NOT NULL,
  -- AS-584. The order the final pass confirmed them in, per listening.
  "seq"          INTEGER        NOT NULL,
  "start_ms"     INTEGER        NOT NULL,
  "end_ms"       INTEGER        NOT NULL,
  "text"         TEXT           NOT NULL,
  -- ADR-014 E4b fills it; until then nobody is said to have said it.
  "speaker"      VARCHAR(16),
  -- The application's clock: the purge (AS-057, AS-588) counts from it.
  "created_at"   TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "transcript_word_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transcript_word_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "transcript_word_scope"
    CHECK ("scope" IN ('CONSULTATION', 'PREPARATION')),
  CONSTRAINT "transcript_word_seq_non_negative" CHECK ("seq" >= 0),
  -- A word may last no time at all on whisper's clock, never less.
  CONSTRAINT "transcript_word_span"
    CHECK ("start_ms" >= 0 AND "end_ms" >= "start_ms"),
  -- CAI-036 answers at most 200 characters a word.
  CONSTRAINT "transcript_word_has_text"
    CHECK (length(btrim("text")) > 0 AND length("text") <= 200),
  CONSTRAINT "transcript_word_speaker_later" CHECK ("speaker" IS NULL)
);

CREATE UNIQUE INDEX "transcript_word_once"
  ON "transcript_word" ("encounter_id", "scope", "seq");

-- AS-057, AS-588. The purge reads by age.
CREATE INDEX "transcript_word_created_at_idx" ON "transcript_word" ("created_at");

-- AS-052, AS-584. What was confirmed is not rewritten: the purge, «Borrar
-- ahora» and «Cancelar» delete, nothing updates.
CREATE FUNCTION transcript_word_is_kept_as_heard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'transcript_word_is_kept_as_heard: a word is never rewritten'
    USING ERRCODE = 'check_violation',
          CONSTRAINT = 'transcript_word_is_kept_as_heard';
END;
$$;

CREATE TRIGGER "transcript_word_is_kept_as_heard"
  BEFORE UPDATE ON "transcript_word"
  FOR EACH ROW EXECUTE FUNCTION transcript_word_is_kept_as_heard();
