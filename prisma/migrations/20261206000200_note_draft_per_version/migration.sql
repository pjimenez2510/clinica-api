-- AS-649 (ADR-017, D-417 D). A draft per transcript version, not per end:
-- C6 can move edges and words while the end stays, and the same end then
-- answered the old draft (the second «Proponer» worked by chance).

ALTER TABLE "note_draft"
  ADD COLUMN "transcript_version" CHAR(64),
  ADD COLUMN "source" VARCHAR(16);

-- The drafts kept before this had no version: each gets one of its own, so
-- none is taken for a draft of a transcript read again. Their source is not
-- known —read from the live lines, before any of this—: NULL, never
-- 'listening', which the screen would read as «the whole pass failed»
-- (clinical review M2).
UPDATE "note_draft"
SET "transcript_version" = encode(sha256(convert_to('before-AS-649:' || "id"::text, 'UTF8')), 'hex');

ALTER TABLE "note_draft"
  ALTER COLUMN "transcript_version" SET NOT NULL,
  DROP CONSTRAINT "note_draft_once_per_stretch",
  ADD CONSTRAINT "note_draft_once_per_version" UNIQUE ("encounter_id", "transcript_version"),
  ADD CONSTRAINT "note_draft_version_is_sha256" CHECK ("transcript_version" ~ '^[0-9a-f]{64}$'),
  -- NULL is meant here (a draft from before AS-649): spelt out, not left to `IN`.
  ADD CONSTRAINT "note_draft_source_known" CHECK ("source" IS NULL OR "source" IN ('whole', 'listening'));
