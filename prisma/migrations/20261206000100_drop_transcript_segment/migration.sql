-- AS-644 (ADR-017 D, D-417). The listening no longer transcribes live: the
-- words of the final pass (`transcript_word`) are the only transcript, and
-- every reader reads their turns (AS-645). The live lines go with their
-- table: they were development data (no production yet).
DROP TRIGGER IF EXISTS trg_transcript_segment_label_closes_with_signature ON "transcript_segment";
DROP TRIGGER IF EXISTS "transcript_segment_is_kept_as_heard" ON "transcript_segment";
DROP TABLE "transcript_segment";
DROP FUNCTION IF EXISTS transcript_segment_label_closes_with_signature();
DROP FUNCTION IF EXISTS transcript_segment_is_kept_as_heard();

-- AS-523, AS-644. «Borrar ahora» records the words it took: there are no
-- lines any more.
ALTER TABLE "transcript_erasure" RENAME COLUMN "segments" TO "words";
