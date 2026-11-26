-- trail_of_toma_citas_clearing
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · D-385 §2 · THE MARKS «TOMA CITAS» CLEARS, ONE TRAIL ROW EACH
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Switching «Toma citas» clears every mark of AG-221 of the practitioner,
-- at every site, and the appointment's history did not say who did it: an
-- administrator of one site could clear the marks of another one and leave
-- no row per appointment («Deshacer» and ST-061 leave one each).
--
-- The trigger stays the ONE place that clears on that change («venga de
-- donde venga»), and now writes the row itself, in the same statement. WHO
-- comes from what the application declared in this same transaction:
--
--   set_config('clinica.audit_actor', '{"userId":…,"ip":…,"userAgent":…,"at":…}', true)
--
-- (`declareAuditActorInTransaction`, shared/infrastructure/audit). `at` is
-- the application's clock, as every other trail row (`@default(now())` is
-- filled by the client): the e2e move that clock. A change that did not come
-- from the application (psql, a seed) still leaves its rows, without an
-- account and at the base's time: no path without a trail, and no seed
-- refused for it.

CREATE OR REPLACE FUNCTION practitioner_schedulable_clears_attendance_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  actor jsonb := NULLIF(current_setting('clinica.audit_actor', true), '')::jsonb;
BEGIN
  IF NEW.schedulable IS DISTINCT FROM OLD.schedulable THEN
    WITH cleared AS (
      UPDATE "agenda_entry"
         SET attendance_confirmed_by_id = NULL,
             attendance_confirmed_at = NULL
       WHERE practitioner_id = NEW.id
         AND attendance_confirmed_at IS NOT NULL
      RETURNING id
    )
    INSERT INTO "access_audit"
      (occurred_at, user_id, resource_type, resource_id, action, ip, user_agent)
    SELECT COALESCE((actor ->> 'at')::timestamptz, CURRENT_TIMESTAMP),
           (actor ->> 'userId')::uuid,
           'agenda_entry_attendance_confirmation',
           cleared.id::text,
           'DELETE',
           (actor ->> 'ip')::inet,
           actor ->> 'userAgent'
      FROM cleared;
  END IF;
  RETURN NULL;
END;
$$;
