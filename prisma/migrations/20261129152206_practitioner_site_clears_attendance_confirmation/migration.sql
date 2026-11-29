-- practitioner_site_clears_attendance_confirmation
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · ST-056 · D-386 §2 · UNLINKING A SITE CLEARS ITS MARKS
-- ═══════════════════════════════════════════════════════════════════════════
--
-- The mark of AG-221 says «this practitioner attends this appointment HERE».
-- Taking the site away from the practitioner left it, inert while they did
-- not attend there; linked again, it came back to life and the appointment
-- stopped counting in AG-220's `toMove`, though somebody had said it would
-- not be attended.
--
-- IN THE BASE, AS THE ONE ON «TOMA CITAS», so no path removes the link and
-- keeps the marks: the replacement of ST-007, psql, the cascade of a site or
-- practitioner removed. The same function clears and writes the trail, for
-- that site only: pending appointments from the start of the clinical day of
-- the instant the application declared (`clinica.audit_actor`), one
-- `DELETE` row each with that account.
--
-- Row-level: ST-007 removes only the sites unmarked (prisma-staff.repository
-- `replacePractitionerSites`), so a site that stays fires nothing.

CREATE FUNCTION practitioner_site_clears_attendance_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM clear_pending_attendance_confirmations(OLD.practitioner_id, OLD.site_id);
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_practitioner_site_clears_attendance_confirmation
  AFTER DELETE ON "practitioner_site"
  FOR EACH ROW
  EXECUTE FUNCTION practitioner_site_clears_attendance_confirmation();
