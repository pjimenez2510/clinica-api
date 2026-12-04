-- AS-662 (D-422 B). The stretches the pass did not hear that a draft read,
-- kept with it when it is written: the note says what that draft missed, and
-- never a stretch of a later run it did not read (code review I1). Pairs of
-- start and end, in the listening's clock, as `listening_final_pass.unheard_ms`.

ALTER TABLE "note_draft"
  ADD COLUMN "unheard_ms" INTEGER[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "note_draft_unheard_in_pairs" CHECK (cardinality("unheard_ms") % 2 = 0);
