-- ORD-190 (D-348 §2). Who transcribed each report: the session's account,
-- written by the application on every insert (register, correct, complete) and
-- never a field of the request. The results PDF prints it (DOC-124).
-- One transaction: Prisma does not wrap a migration, and a half-applied one
-- (the column without its fill or its trigger) is the worst state to be in.
BEGIN;

ALTER TABLE "diagnostic_report" ADD COLUMN "recorded_by_id" UUID;

ALTER TABLE "diagnostic_report"
  ADD CONSTRAINT "diagnostic_report_recorded_by_fk"
  FOREIGN KEY ("recorded_by_id") REFERENCES "app_user"("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ORD-190. The reports recorded before the rule take it from the `CREATE` row
-- the service has always written for them (`diagnostic_report`, its id), the
-- earliest one; without it, or with an account no longer there, they stay
-- NULL rather than naming somebody who did not transcribe them.
UPDATE "diagnostic_report" AS report
   SET "recorded_by_id" = origin."user_id"
  FROM (
    SELECT DISTINCT ON (audit."resource_id")
           audit."resource_id", audit."user_id"
      FROM "access_audit" AS audit
      JOIN "app_user" AS account ON account."id" = audit."user_id"
     WHERE audit."resource_type" = 'diagnostic_report'
       AND audit."action" = 'CREATE'
     ORDER BY audit."resource_id", audit."occurred_at", audit."id"
  ) AS origin
 WHERE origin."resource_id" = report."id"::text;

-- ORD-190. Who transcribed it does not change afterwards: a report is
-- corrected by another report (ORD-050), never by rewriting its author.
CREATE OR REPLACE FUNCTION diagnostic_report_recorded_by_frozen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."recorded_by_id" IS DISTINCT FROM OLD."recorded_by_id" THEN
    RAISE EXCEPTION 'diagnostic_report_recorded_by_frozen: who transcribed a report never changes'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'diagnostic_report_recorded_by_frozen';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_diagnostic_report_recorded_by_frozen"
  BEFORE UPDATE OF "recorded_by_id" ON "diagnostic_report"
  FOR EACH ROW EXECUTE FUNCTION diagnostic_report_recorded_by_frozen();

COMMIT;
