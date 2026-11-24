-- agenda_entry_status_transition
--
-- Escrito a mano (scripts/new-migration.mts): `prisma migrate dev` está
-- prohibido en este repositorio.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-215 · D-361 §1 · THE STATUS MACHINE OF THE AGENDA, IN THE DATABASE
-- ═══════════════════════════════════════════════════════════════════════════
--
-- WHAT WAS MISSING (audit A1, annex BA-1). `agenda/domain/status-machine.ts`
-- is the table of SPEC §5, and it held only for the writers that called it.
-- `encounter` wrote `agenda_entry.status` with its own statements, and the
-- history showed `IN_PROGRESS → CHECKED_IN`, a step the table declared
-- impossible — nothing in the database objected. The application now asks
-- the agenda (`AppointmentFlow`); this trigger is what makes the next writer
-- that forgets to ask fail loudly instead of rewriting the trail (AG-004).
--
-- THE TABLE, SAID ONCE MORE. The same pairs as `ADMITTED` and
-- `ADMITTED_TO_THE_ATTENTION` in the status machine, plus the three ways
-- back that have their own functions there:
--
--   * a block: `BLOCKED → CANCELLED` (AG-114) and back (AG-154). A block never
--     takes an appointment transition (AG-046);
--   * `NO_SHOW → BOOKED | CONFIRMED`, the no-show undone the same day (AG-163);
--   * `IN_PROGRESS → CHECKED_IN`, the attention's step back (AG-147, AG-149),
--     ONLY WHEN EVERY ATTENTION OF THE APPOINTMENT ENDED WITHOUT A
--     CONSULTATION — annulled (`ENTERED_IN_ERROR`) or interrupted
--     (`DISCONTINUED`): the annulment and the interruption both end the
--     attention before they move the appointment, in the same transaction.
--     The list names what ENDED and not what is live, the safe side EN-168
--     takes too: an attention open, on hold, or signed and discharged
--     (`DISCHARGED`, the appointment still `IN_PROGRESS` until reception marks
--     it attended, AG-153) keeps the patient out of the waiting room, and so
--     does any status `encounter_status` gains tomorrow.
--
-- `UPDATE OF status` and `IS DISTINCT FROM`: every other write to the row —
-- the patient axis, the board note, an edit in place — fires nothing, and
-- writing the same status again is not a transition.
--
-- NOT REFUSED: a superuser who disables the trigger, or replica mode — the
-- same door every immutability trigger here leaves, used by the integration
-- suite to truncate between tests.
--
-- The order of the arms mirrors the SPEC's table so the two can be read side
-- by side; it is not a hot path (one row per human click).

CREATE OR REPLACE FUNCTION agenda_entry_status_transition_admitted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  admitted boolean;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.kind = 'BLOCK' THEN
    admitted := (OLD.status, NEW.status) IN (
      ('BLOCKED'::agenda_status, 'CANCELLED'::agenda_status),
      ('CANCELLED'::agenda_status, 'BLOCKED'::agenda_status)
    );
  ELSE
    admitted := CASE OLD.status
      WHEN 'BOOKED' THEN NEW.status IN ('CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'ENTERED_IN_ERROR')
      WHEN 'CONFIRMED' THEN NEW.status IN ('CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'ENTERED_IN_ERROR')
      WHEN 'CHECKED_IN' THEN NEW.status IN ('IN_PROGRESS', 'CANCELLED', 'LEFT_WITHOUT_BEING_SEEN')
      WHEN 'IN_PROGRESS' THEN
        NEW.status = 'FULFILLED'
        OR (
          NEW.status = 'CHECKED_IN'
          AND NOT EXISTS (
            SELECT 1 FROM encounter
            WHERE encounter.agenda_entry_id = NEW.id
              AND encounter.status NOT IN ('ENTERED_IN_ERROR', 'DISCONTINUED')
          )
        )
      WHEN 'NO_SHOW' THEN NEW.status IN ('BOOKED', 'CONFIRMED')
      ELSE false
    END;
  END IF;

  IF admitted IS NOT TRUE THEN
    RAISE EXCEPTION
      'agenda_entry status transition % -> % is not admitted', OLD.status, NEW.status
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'agenda_entry_status_transition',
            HINT = 'The appointment moves only by the agenda''s status machine '
                   '(AG-040, AG-215). Another module asks through AppointmentFlow; '
                   'IN_PROGRESS -> CHECKED_IN needs the attention annulled or interrupted first.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_agenda_entry_status_transition
  BEFORE UPDATE OF status ON agenda_entry
  FOR EACH ROW
  EXECUTE FUNCTION agenda_entry_status_transition_admitted();
