-- agenda_entry_attendance_confirmation
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · D-379 §1 · «CONFIRMED THAT THEY ATTEND IT»
-- ═══════════════════════════════════════════════════════════════════════════
--
-- A practitioner with «Toma citas» off may still attend what was already
-- booked (D-367 §5). Reception calls and confirms it; until now nothing kept
-- that answer, and the agenda's button stayed on all day (AG-220, D-377 §1).
-- Who confirmed and when, on the appointment itself: the row is versioned by
-- `record_version`, and the trail row of `access_audit` is written by the
-- application in the same transaction.
--
-- THE CONFIRMATION IS OF THIS PRACTITIONER AT THIS HOUR. Reception asked
-- «¿atiende a la paciente del martes a las 10:00?», and the answer says
-- nothing about another practitioner or another hour. So the trigger below
-- clears it whenever `practitioner_id` or `starts_at` change, whoever writes
-- the row: an edit in place, a move, a script. In the database and not in the
-- service, because every writer of those two columns would have to remember.

ALTER TABLE "agenda_entry"
  ADD COLUMN "attendance_confirmed_by_id" UUID,
  ADD COLUMN "attendance_confirmed_at" TIMESTAMPTZ(6);

ALTER TABLE "agenda_entry"
  ADD CONSTRAINT "agenda_entry_attendance_confirmed_by_fk"
  FOREIGN KEY ("attendance_confirmed_by_id") REFERENCES "app_user"("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Who and when go together: a confirmation without either is not one.
ALTER TABLE "agenda_entry"
  ADD CONSTRAINT "agenda_entry_attendance_confirmation_stamped" CHECK (
    ("attendance_confirmed_by_id" IS NULL) = ("attendance_confirmed_at" IS NULL)
  );

CREATE OR REPLACE FUNCTION agenda_entry_attendance_confirmation_reset()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.practitioner_id IS DISTINCT FROM OLD.practitioner_id
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    NEW.attendance_confirmed_by_id := NULL;
    NEW.attendance_confirmed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- `UPDATE OF` the two columns: the board note, the status and every other
-- write fire nothing. A BEFORE trigger, so the cleared row is the one stored
-- (and the one `record_version` archives).
CREATE TRIGGER trg_agenda_entry_attendance_confirmation_reset
  BEFORE UPDATE OF "practitioner_id", "starts_at" ON "agenda_entry"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_entry_attendance_confirmation_reset();
