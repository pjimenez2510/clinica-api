-- AG-225 (fix/lista-espera-barrido). Un intento de contacto sólo se registra
-- sobre una entrada abierta (AG-067), lo escriba quien lo escriba.
--
-- Hasta aquí lo garantizaba el único camino de escritura de la aplicación, bajo
-- el bloqueo de AG-223; una importación o un `psql` podían añadir un cuarto
-- intento a una entrada caducada o agendada. Ahora lo dice la base.
--
-- `FOR SHARE` y no una lectura simple: entre esta comprobación y el final de la
-- transacción nadie cierra la entrada (cerrarla es un UPDATE, que espera). La
-- aplicación ya tiene la fila `FOR UPDATE` en esa misma transacción, así que
-- para ella no cambia nada. Quien inserte fuera de la aplicación y después
-- cambie el estado de la entrada en la misma transacción debe tomarla antes
-- `FOR UPDATE`: dos transacciones que sólo tienen el `FOR SHARE` e intentan
-- subirlo a la vez acaban en 40P01.
--
-- Corregir el último intento de una caducada sigue permitido (AG-165): es un
-- UPDATE de `waitlist_contact_attempt`, no un INSERT.
--
-- El mensaje lleva «takes no contact attempt» a propósito: el adaptador
-- (`translateWaitlistRejection`) lo reconoce por el texto y responde
-- `WAITLIST_ENTRY_CLOSED`.
CREATE OR REPLACE FUNCTION waitlist_contact_attempt_on_open_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
-- Fijado: una restauración de sólo datos con `search_path = ''` no debe
-- dejar de encontrar la tabla.
SET search_path = public, pg_temp
AS $$
DECLARE
  entry_status text;
BEGIN
  SELECT e."status"::text
    INTO entry_status
    FROM "waitlist_entry" e
   WHERE e."id" = NEW."waitlist_entry_id"
     FOR SHARE;

  -- Una entrada que no existe la rechaza la clave foránea, con su mensaje.
  IF entry_status IS NOT NULL
     AND entry_status NOT IN ('WAITING', 'CONTACTED') THEN
    RAISE EXCEPTION
      'waitlist entry % is closed as % and takes no contact attempt',
      NEW."waitlist_entry_id", entry_status
      USING ERRCODE = 'check_violation',
            HINT = 'AG-067, AG-225. Una entrada cerrada no se llama: si el '
                   'paciente sigue esperando, inscríbalo de nuevo.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_waitlist_contact_attempt_on_open_entry"
  BEFORE INSERT ON "waitlist_contact_attempt"
  FOR EACH ROW
  EXECUTE FUNCTION waitlist_contact_attempt_on_open_entry();
