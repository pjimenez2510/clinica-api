-- AS-321, AS-529 (author, 26-10-2026). Who was listening when a line was
-- heard: the account whose voiceprint labelled it «PROFESSIONAL». Per line,
-- because a preparation is taken over by whoever takes the vitals (AS-244)
-- and the listening's `started_by` is the last one only. Null on the lines
-- kept before this column; never rewritten (transcript_segment_is_kept_as_heard
-- already refuses any change but the label).
ALTER TABLE "transcript_segment"
  ADD COLUMN "heard_by" UUID,
  ADD CONSTRAINT "transcript_segment_heard_by_fkey"
    FOREIGN KEY ("heard_by") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
