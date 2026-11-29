-- attendance_marks_pending_only
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · D-386 §3 · «TOMA CITAS» CLEARS ONLY THE PENDING MARKS
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Switching «Toma citas» cleared the mark of AG-221 of EVERY appointment of
-- the practitioner, also the ones already attended, past or released, and
-- since D-385 §2 each left its `DELETE` row: the history of an attended
-- appointment said its confirmation was withdrawn. A mark on an attended
-- appointment is history. Now only the pending ones go, the same set ST-061
-- withdraws (`confirmedPending`, prisma-attendance-withdrawal.ts): an
-- `APPOINTMENT`, `BOOKED` or `CONFIRMED`, unreleased, from the start of
-- today's clinical day in America/Guayaquil.
--
-- «TODAY» IS THE APPLICATION'S. The base's `now()` does not follow the clock
-- the e2e move, so the day is taken from the `at` the application declared in
-- this transaction (`declareAuditActorInTransaction`), the same instant the
-- trail rows carry. A change that did not come from the application (psql, a
-- seed) judges by the base's time, as its trail rows do.
--
-- `clear_pending_attendance_confirmations` is the ONE place that says what
-- is cleared and writes its trail; D-386 §2 (unlinking a site) calls it too,
-- for that site only.

CREATE FUNCTION clear_pending_attendance_confirmations(
  p_practitioner_id uuid,
  p_site_id uuid  -- NULL: every site
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  actor jsonb := NULLIF(current_setting('clinica.audit_actor', true), '')::jsonb;
  declared_at timestamptz := COALESCE((actor ->> 'at')::timestamptz, CURRENT_TIMESTAMP);
  -- Midnight of `declared_at`'s calendar day in Guayaquil, back as an instant.
  today_starts_at timestamptz :=
    date_trunc('day', declared_at AT TIME ZONE 'America/Guayaquil')
      AT TIME ZONE 'America/Guayaquil';
BEGIN
  WITH cleared AS (
    UPDATE "agenda_entry"
       SET attendance_confirmed_by_id = NULL,
           attendance_confirmed_at = NULL
     WHERE practitioner_id = p_practitioner_id
       AND (p_site_id IS NULL OR site_id = p_site_id)
       AND attendance_confirmed_at IS NOT NULL
       AND kind = 'APPOINTMENT'
       AND status IN ('BOOKED', 'CONFIRMED')
       AND released_at IS NULL
       AND starts_at >= today_starts_at
    RETURNING id
  )
  INSERT INTO "access_audit"
    (occurred_at, user_id, resource_type, resource_id, action, ip, user_agent)
  SELECT declared_at,
         (actor ->> 'userId')::uuid,
         'agenda_entry_attendance_confirmation',
         cleared.id::text,
         'DELETE',
         (actor ->> 'ip')::inet,
         actor ->> 'userAgent'
    FROM cleared;
END;
$$;

CREATE OR REPLACE FUNCTION practitioner_schedulable_clears_attendance_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.schedulable IS DISTINCT FROM OLD.schedulable THEN
    PERFORM clear_pending_attendance_confirmations(NEW.id, NULL);
  END IF;
  RETURN NULL;
END;
$$;
