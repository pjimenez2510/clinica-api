-- ORD-190 (revision of the branch). A report recorded from now on names who
-- transcribed it: NULL is only for the ones before the rule. Not a CHECK —
-- even `NOT VALID` would refuse any later UPDATE of an old row (cancelling it)
-- because the check runs on the new version of the row—, a trigger on INSERT.
CREATE OR REPLACE FUNCTION diagnostic_report_recorded_by_required()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."recorded_by_id" IS NULL THEN
    RAISE EXCEPTION 'diagnostic_report_recorded_by_required: a new report names the account that transcribed it'
      USING ERRCODE = 'not_null_violation',
            CONSTRAINT = 'diagnostic_report_recorded_by_required';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_diagnostic_report_recorded_by_required" ON "diagnostic_report";
CREATE TRIGGER "trg_diagnostic_report_recorded_by_required"
  BEFORE INSERT ON "diagnostic_report"
  FOR EACH ROW EXECUTE FUNCTION diagnostic_report_recorded_by_required();
