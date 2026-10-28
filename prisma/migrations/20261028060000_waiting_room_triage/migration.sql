-- waiting_room_triage
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- La sala de espera con prioridad (D-306 §1–§2, D-307; feat/sala-espera-triaje):
--   1. AG-190. La llegada sin cita no ocupa calendario ni es sobrecupo.
--   2. AG-193, AG-194. El color de Manchester de quien espera, con su
--      historial de sólo inserción, el motivo al bajar y el vigente en la cita.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. AG-190. La llegada sin cita
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Tercera razón de no ocupar calendario, junto al sobrecupo autorizado y a la
-- emergencia movida a hoy (AG-173): el paciente ya está aquí y no pidió hora.
-- Ocupando calendario, el segundo que llega para el mismo médico chocaría con
-- el `EXCLUDE`; como sobrecupo, pediría una autorización que recepción no
-- puede dar con la sala llena. Quién la registró es `created_by_id`.
ALTER TABLE "agenda_entry"
  ADD COLUMN IF NOT EXISTS "walk_in_at" TIMESTAMPTZ(6);

COMMENT ON COLUMN "agenda_entry"."walk_in_at" IS
  'AG-190 (D-306 §2): instante en que se registro la llegada sin cita; sin calendario y sin sobrecupo.';

ALTER TABLE "agenda_entry"
  DROP CONSTRAINT IF EXISTS "agenda_entry_overbooking_coherence";
ALTER TABLE "agenda_entry"
  ADD CONSTRAINT "agenda_entry_overbooking_coherence" CHECK (
    CASE
      WHEN blocks_calendar
        THEN overbooking_authorised_by_id IS NULL
         AND overbooking_reason IS NULL
         AND emergency_moved_at IS NULL
         AND walk_in_at IS NULL
      WHEN emergency_moved_at IS NOT NULL OR walk_in_at IS NOT NULL
        THEN overbooking_authorised_by_id IS NULL
         AND overbooking_reason IS NULL
      ELSE overbooking_authorised_by_id IS NOT NULL
       AND (overbooking_reason IS NULL OR btrim(overbooking_reason) <> '')
    END
  );

-- Sólo una cita de ventanilla llega sin cita. `IS NOT DISTINCT FROM` y no
-- `=`: un bloqueo tiene el canal nulo, y `NULL = 'WALK_IN'` dejaría pasar la
-- marca en él (memoria «CHECK con NULL IN pasa»).
ALTER TABLE "agenda_entry"
  ADD CONSTRAINT "agenda_entry_walk_in_is_a_counter_appointment" CHECK (
    walk_in_at IS NULL
    OR (kind = 'APPOINTMENT' AND booking_channel IS NOT DISTINCT FROM 'WALK_IN')
  );

-- AG-203. El mismo paciente no espera dos veces sin cita en una sede: dos
-- recepcionistas que lo registran a la vez dejarían dos filas, dos atenciones
-- posibles y dos cobros. Con `blocks_calendar = false` el `EXCLUDE` del
-- paciente no lo ve; este índice sí.
CREATE UNIQUE INDEX "agenda_entry_one_waiting_walk_in_per_patient"
  ON "agenda_entry" ("site_id", "patient_id")
  WHERE "walk_in_at" IS NOT NULL
    AND "status" = 'CHECKED_IN'
    AND "released_at" IS NULL;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. AG-193, AG-194. El color de Manchester
-- ═══════════════════════════════════════════════════════════════════════════
--
-- EL ORDEN DEL ENUM ES LA PRIORIDAD: `RED < ORANGE < … < BLUE`. Es lo que deja
-- a la base decir «bajó» con `>` (AG-194) sin una tabla de rangos aparte.
CREATE TYPE "triage_level" AS ENUM ('RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE');

-- El vigente, en la cita: es lo que ordena el tablero (AG-195) sin un join
-- por fila. Lo escribe SÓLO el disparador de la asignación, y fuera del
-- `WHEN` del versionado: cambiar el color no es editar la cita.
ALTER TABLE "agenda_entry"
  ADD COLUMN IF NOT EXISTS "triage_level" "triage_level",
  ADD COLUMN IF NOT EXISTS "triage_level_at" TIMESTAMPTZ(6);

ALTER TABLE "agenda_entry"
  ADD CONSTRAINT "agenda_entry_triage_level_stamped" CHECK (
    (triage_level IS NULL) = (triage_level_at IS NULL)
  );

CREATE TABLE "agenda_triage_assignment" (
  "id"              UUID          NOT NULL DEFAULT uuidv7(),
  "agenda_entry_id" UUID          NOT NULL,
  "level"           "triage_level" NOT NULL,
  -- Lo pone el disparador, nunca quien inserta: es el vigente que se leyó con
  -- la fila bloqueada, y por eso dos cambios a la vez quedan encadenados.
  "previous_level"  "triage_level",
  "reason"          VARCHAR(500),
  "assigned_by_id"  UUID          NOT NULL,
  "assigned_at"     TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "agenda_triage_assignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agenda_triage_assignment_entry_fk"
    FOREIGN KEY ("agenda_entry_id") REFERENCES "agenda_entry"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "agenda_triage_assignment_assigned_by_fk"
    FOREIGN KEY ("assigned_by_id") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  -- AG-194. Bajar la prioridad dice por qué; subirla, o la primera, no.
  CONSTRAINT "agenda_triage_assignment_lowering_states_a_reason" CHECK (
    previous_level IS NULL
    OR level <= previous_level
    OR (reason IS NOT NULL AND btrim(reason) <> '')
  ),
  CONSTRAINT "agenda_triage_assignment_reason_not_blank" CHECK (
    reason IS NULL OR btrim(reason) <> ''
  )
);

CREATE INDEX "agenda_triage_assignment_entry_at"
  ON "agenda_triage_assignment" ("agenda_entry_id", "assigned_at");

COMMENT ON TABLE "agenda_triage_assignment" IS
  'AG-193 (D-306 §1): cada color de Manchester asignado a quien espera, con quien, cuando y el anterior. Solo insercion.';

-- AG-193. Antes de insertar: la cita, bloqueada, dice el color anterior y si
-- el paciente sigue esperando al médico: `ARRIVED`, `IN_PREPARATION` o `READY`
-- (es tras guardar los signos cuando se propone subirlo, AG-198). Con el
-- médico ya delante, un color no ordena nada y sólo ensuciaría el historial.
CREATE OR REPLACE FUNCTION agenda_triage_assignment_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  entry RECORD;
BEGIN
  SELECT "kind", "status", "released_at", "subject_status", "triage_level",
         "triage_level_at"
    INTO entry
    FROM "agenda_entry"
   WHERE "id" = NEW."agenda_entry_id"
   FOR UPDATE;

  -- En sala y no liberada: una cita anulada con el paciente aún marcado en
  -- sala no espera a nadie (`CHECKED_IN → CANCELLED` no toca el eje del
  -- paciente), y un color en ella avisaría de una prioridad que no está.
  IF NOT FOUND OR entry."kind" <> 'APPOINTMENT'
     OR entry."status" <> 'CHECKED_IN'
     OR entry."released_at" IS NOT NULL
     OR entry."subject_status" IS NULL
     OR entry."subject_status" NOT IN ('ARRIVED', 'IN_PREPARATION', 'READY') THEN
    RAISE EXCEPTION 'agenda_triage_assignment_patient_is_waiting: only a patient who is waiting takes a triage colour'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'agenda_triage_assignment_patient_is_waiting',
            HINT = 'El color se asigna mientras el paciente espera al médico: en sala, en preparación o listo.';
  END IF;

  -- El historial va en el orden en que se escribió: un color con un instante
  -- anterior al vigente dejaría la secuencia ambigua como constancia.
  IF entry."triage_level_at" IS NOT NULL
     AND NEW."assigned_at" < entry."triage_level_at" THEN
    RAISE EXCEPTION 'agenda_triage_assignment_in_order: a triage colour cannot predate the one in force'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'agenda_triage_assignment_in_order',
            HINT = 'Vuelva a intentarlo: otra persona cambió la prioridad en el mismo momento.';
  END IF;

  NEW."previous_level" := entry."triage_level";
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_agenda_triage_assignment_before_insert"
  BEFORE INSERT ON "agenda_triage_assignment"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_triage_assignment_before_insert();

-- Después: el vigente pasa a la cita, en la misma transacción.
CREATE OR REPLACE FUNCTION agenda_triage_assignment_after_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "agenda_entry"
     SET "triage_level" = NEW."level",
         "triage_level_at" = NEW."assigned_at"
   WHERE "id" = NEW."agenda_entry_id";
  RETURN NULL;
END;
$$;

CREATE TRIGGER "trg_agenda_triage_assignment_after_insert"
  AFTER INSERT ON "agenda_triage_assignment"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_triage_assignment_after_insert();

-- Sólo inserción, como el historial de estados (AG-005).
CREATE OR REPLACE FUNCTION agenda_triage_assignment_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'agenda_triage_assignment is append-only: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'El historial de colores dice quién clasificó a quién y cuándo, y no se altera (AG-193).';
END;
$$;

CREATE TRIGGER "trg_agenda_triage_assignment_immutable"
  BEFORE UPDATE OR DELETE ON "agenda_triage_assignment"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_triage_assignment_insert_only();

CREATE TRIGGER "trg_agenda_triage_assignment_no_truncate"
  BEFORE TRUNCATE ON "agenda_triage_assignment"
  FOR EACH STATEMENT
  EXECUTE FUNCTION agenda_triage_assignment_insert_only();

-- El vigente de la cita sólo lo escribe el disparador de arriba: un `UPDATE`
-- de la API que lo tocara dejaría la sala ordenada por un color sin historial.
-- `pg_trigger_depth() > 1` es la escritura que viene de la asignación.
CREATE OR REPLACE FUNCTION agenda_entry_triage_level_from_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW."triage_level" IS DISTINCT FROM OLD."triage_level"
      OR NEW."triage_level_at" IS DISTINCT FROM OLD."triage_level_at")
     AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'agenda_entry_triage_level_from_assignment: the triage colour changes only through agenda_triage_assignment'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'agenda_entry_triage_level_from_assignment',
            HINT = 'Inserte una fila en agenda_triage_assignment.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_agenda_entry_triage_level_from_assignment"
  BEFORE UPDATE OF "triage_level", "triage_level_at" ON "agenda_entry"
  FOR EACH ROW
  EXECUTE FUNCTION agenda_entry_triage_level_from_assignment();

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. D-307 §9. El interruptor del triaje se retira
-- ═══════════════════════════════════════════════════════════════════════════
--
-- El triaje como capacidad que se encendía por sede (EN-148, EN-149) se
-- sustituye por el color de quien espera, en todas las sedes (AG-193).
ALTER TABLE "site_parameter" DROP COLUMN IF EXISTS "triage_enabled";

COMMIT;
