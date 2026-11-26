-- agenda_attendance_confirmation_follows_the_question
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · D-379 §1 · THE CONFIRMATION ANSWERS ONE QUESTION, AND ONLY THAT ONE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Clinical review of the branch (G1, D1). Reception asked «¿atiende a la
-- paciente del martes a las 10:00, ahora que no toma citas?». The answer
-- stops being that answer when:
--
--   * the PATIENT of the appointment changes (an edit in place): another
--     person, another conversation. Added to the row's own trigger;
--   * «Toma citas» changes, in either direction. Switching it off again is
--     the urgent leave of D-377 §1: a confirmation given weeks ago for a
--     change of schedule would keep that patient out of the agenda's button
--     the morning the practitioner calls in sick. So every pending
--     appointment of the practitioner loses it, and reception asks again.
--
-- The `practitioner` trigger writes only the two columns of the mark, which
-- `trg_agenda_entry_record_version` does not watch: no edit stamp is needed,
-- and none is invented.

CREATE OR REPLACE FUNCTION agenda_entry_attendance_confirmation_reset()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.practitioner_id IS DISTINCT FROM OLD.practitioner_id
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    NEW.attendance_confirmed_by_id := NULL;
    NEW.attendance_confirmed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agenda_entry_attendance_confirmation_reset ON "agenda_entry";
CREATE TRIGGER trg_agenda_entry_attendance_confirmation_reset
  BEFORE UPDATE OF "practitioner_id", "starts_at", "patient_id" ON "agenda_entry"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_entry_attendance_confirmation_reset();

CREATE OR REPLACE FUNCTION practitioner_schedulable_clears_attendance_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.schedulable IS DISTINCT FROM OLD.schedulable THEN
    UPDATE "agenda_entry"
       SET attendance_confirmed_by_id = NULL,
           attendance_confirmed_at = NULL
     WHERE practitioner_id = NEW.id
       AND attendance_confirmed_at IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_practitioner_schedulable_clears_attendance_confirmation
  AFTER UPDATE OF "schedulable" ON "practitioner"
  FOR EACH ROW
  EXECUTE FUNCTION practitioner_schedulable_clears_attendance_confirmation();
