-- transcript_word_voice
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- ADR-014 E4b (AS-589, AS-590, AS-594). Who said each confirmed word:
--   - `transcript_word.speaker`: the voice clinica-ai's layer C gave it
--     (CAI-042 to CAI-046) —the professional by the voiceprint, another voice
--     in the order it first spoke, or `unsure`—, or nobody.
--   - `transcript_word.speaker_source`: `MODEL` while the layer gives it and
--     may still correct it (`voiceChanges`); `PROFESSIONAL` once corrected by
--     hand (AS-317), which the model never touches again.
--   - The word stays as heard (AS-052): only its speaker and source change,
--     the model's only while the listening's final pass is not DONE.
--   - `listening_final_pass.voices_available`: whether the last answer had
--     the voices (AS-593 says it); null until one says. `voice_cuts`: where
--     the voices were named again (AS-592).

ALTER TABLE "transcript_word" DROP CONSTRAINT "transcript_word_speaker_later";

ALTER TABLE "transcript_word" ADD COLUMN "speaker_source" VARCHAR(16);

ALTER TABLE "transcript_word"
  ADD CONSTRAINT "transcript_word_speaker"
    CHECK ("speaker" IS NULL OR "speaker" IN (
      'professional', 'other-1', 'other-2', 'other-3', 'other-4', 'unsure')),
  -- `IS NOT NULL`: a CHECK with `IN` alone lets a NULL through.
  ADD CONSTRAINT "transcript_word_speaker_source"
    CHECK ("speaker_source" IS NULL OR "speaker_source" IN ('MODEL', 'PROFESSIONAL')),
  -- A source says who gave the speaker: none without one, and one with it.
  ADD CONSTRAINT "transcript_word_speaker_has_source"
    CHECK (("speaker" IS NULL) = ("speaker_source" IS NULL)),
  -- AS-594. By hand a turn is said to be someone, never «unsure».
  ADD CONSTRAINT "transcript_word_by_hand_is_someone"
    CHECK ("speaker_source" IS DISTINCT FROM 'PROFESSIONAL' OR "speaker" <> 'unsure');

ALTER TABLE "listening_final_pass" ADD COLUMN "voices_available" BOOLEAN;

-- AS-590, AS-592. Where clinica-ai lost the listening's voices and named them
-- again (`voices.fromMs` > 0: a restart, an expiry, a listening too long):
-- `other-N` before and after a cut are not the same person, so no turn
-- crosses one. In order, each once.
ALTER TABLE "listening_final_pass"
  ADD COLUMN "voice_cuts" INTEGER[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "listening_final_pass_voice_cuts_positive"
    CHECK (0 < ALL ("voice_cuts"));

-- AS-587, AS-596. The stretches the pass could not hear again —audio missing,
-- refused—, as pairs [from, to) on the clock of the listening: there, what was
-- heard live is still read. Only what was jumped, never a silence.
ALTER TABLE "listening_final_pass"
  ADD COLUMN "unheard_ms" INTEGER[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "listening_final_pass_unheard_in_pairs"
    CHECK (cardinality("unheard_ms") % 2 = 0);

-- AS-590. A change of voice names a word by its times: found by them.
CREATE INDEX "transcript_word_by_time_idx"
  ON "transcript_word" ("encounter_id", "scope", "start_ms");

-- AS-052, AS-590. What was heard is never rewritten: the text, the times,
-- the order, the listening and the instant stay. Only who said it may change:
-- by the model while the final pass of its listening is not DONE and the word
-- is not before a cut of the voices (AS-592), and by hand
-- (AS-317) at any time; a word corrected by hand never goes back to the
-- model.
CREATE OR REPLACE FUNCTION transcript_word_is_kept_as_heard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."encounter_id" IS DISTINCT FROM OLD."encounter_id"
     OR NEW."scope" IS DISTINCT FROM OLD."scope"
     OR NEW."seq" IS DISTINCT FROM OLD."seq"
     OR NEW."start_ms" IS DISTINCT FROM OLD."start_ms"
     OR NEW."end_ms" IS DISTINCT FROM OLD."end_ms"
     OR NEW."text" IS DISTINCT FROM OLD."text"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'transcript_word_is_kept_as_heard: a word is never rewritten'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'transcript_word_is_kept_as_heard';
  END IF;
  IF OLD."speaker_source" = 'PROFESSIONAL'
     AND NEW."speaker_source" IS DISTINCT FROM 'PROFESSIONAL' THEN
    RAISE EXCEPTION 'transcript_word_is_kept_as_heard: a speaker set by hand stays'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'transcript_word_is_kept_as_heard';
  END IF;
  IF NEW."speaker_source" IS DISTINCT FROM 'PROFESSIONAL'
     AND (NEW."speaker" IS DISTINCT FROM OLD."speaker"
          OR NEW."speaker_source" IS DISTINCT FROM OLD."speaker_source")
     AND NOT EXISTS (
       SELECT 1 FROM "listening_final_pass" AS p
       WHERE p."encounter_id" = NEW."encounter_id"
         AND p."scope" = NEW."scope"
         AND p."phase" <> 'DONE'
         -- AS-592. What came before a cut of the voices is final too.
         AND NEW."start_ms" >= COALESCE((SELECT max(x) FROM unnest(p."voice_cuts") AS x), 0)) THEN
    RAISE EXCEPTION 'transcript_word_is_kept_as_heard: the voices are final once the pass is done'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'transcript_word_is_kept_as_heard';
  END IF;
  RETURN NEW;
END;
$$;
