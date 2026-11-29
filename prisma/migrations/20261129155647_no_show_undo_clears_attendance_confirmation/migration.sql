-- no_show_undo_clears_attendance_confirmation
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--

--
-- ═══════════════════════════════════════════════════════════════════════════
-- AG-221 · AG-163 · D-387 §1 · UNDOING A NO-SHOW CLEARS ITS MARK
-- ═══════════════════════════════════════════════════════════════════════════
--
-- A no-show keeps its mark «confirmed that they attend it» (AG-221): the
-- clearings of D-386 only touch PENDING appointments, and a mark on a no-show
-- is history while it stays a no-show. When the no-show is undone (AG-163,
-- `NO_SHOW` → `BOOKED`/`CONFIRMED`), the appointment is pending again with
-- a mark that answered another situation, and it would not count in «para
-- mover» although its practitioner does not take appointments. So the mark
-- goes, here, with its `DELETE` trail row, and reception confirms it again
-- if it still holds.
--
-- IN THE BASE, AND ON THE ROW ITSELF. A `BEFORE` trigger on the status
-- change clears `NEW`: no second write of the row, and no path that undoes
-- a no-show without the trail. The row carries the account, address and
-- instant the application declared in this transaction
-- (`declareAuditActorInTransaction`); without a declaration (psql), no
-- account and the base's time, as the triggers of D-386.
--
-- Not `clear_pending_attendance_confirmations`: that one clears by
-- practitioner from today on; this is ONE appointment, the one undone. The
-- trail row has the same shape.

CREATE FUNCTION agenda_entry_no_show_undo_clears_attendance_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  actor jsonb := NULLIF(current_setting('clinica.audit_actor', true), '')::jsonb;
BEGIN
  NEW.attendance_confirmed_by_id := NULL;
  NEW.attendance_confirmed_at := NULL;
  INSERT INTO "access_audit"
    (occurred_at, user_id, resource_type, resource_id, action, ip, user_agent)
  VALUES (COALESCE((actor ->> 'at')::timestamptz, CURRENT_TIMESTAMP),
          (actor ->> 'userId')::uuid,
          'agenda_entry_attendance_confirmation',
          NEW.id::text,
          'DELETE',
          (actor ->> 'ip')::inet,
          actor ->> 'userAgent');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_agenda_entry_no_show_undo_clears_attendance_confirmation
  BEFORE UPDATE OF "status" ON "agenda_entry"
  FOR EACH ROW
  WHEN (OLD.status = 'NO_SHOW'
        AND NEW.status IN ('BOOKED', 'CONFIRMED')
        AND OLD.attendance_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION agenda_entry_no_show_undo_clears_attendance_confirmation();
