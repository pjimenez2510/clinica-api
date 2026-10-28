--
-- arrival_referral
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- «Viene referido» en la llegada (D-306 §4, D-307 §8; feat/llegada-referido-inicio):
--   1. AG-201. La referencia de una llegada: el establecimiento de origen,
--      la fecha y el motivo opcionales, con quién y cuándo la registró.
--   2. AG-202. La hoja de referencia, en la base (D-A-015).
--   Las dos tablas son sólo inserción, como las imágenes de los documentos
--   (DOC-058): ni UPDATE, ni DELETE, ni TRUNCATE.
--
-- `agenda_entry.coverage_check_skipped_reason` NO se toca (AG-191): la llegada
-- ya no lo admite, pero lo ya guardado se queda.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. AG-201. The referral of an arrival
-- ═══════════════════════════════════════════════════════════════════════════
--
-- One per appointment (`arrival_referral_one_per_entry`): an appointment
-- arrives once, and the referral is written in the arrival's own transaction.
-- The origin is free text, with no catalogue of establishments (D-307 §8).
-- The reason is health data: stored, never logged.
CREATE TABLE "arrival_referral" (
  "id"              UUID           NOT NULL DEFAULT uuidv7(),
  "agenda_entry_id" UUID           NOT NULL,
  "origin"          VARCHAR(200)   NOT NULL,
  "referred_on"     DATE,
  "reason"          VARCHAR(500),
  "recorded_by_id"  UUID           NOT NULL,
  "recorded_at"     TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "arrival_referral_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "arrival_referral_one_per_entry" UNIQUE ("agenda_entry_id"),
  CONSTRAINT "arrival_referral_entry_fk"
    FOREIGN KEY ("agenda_entry_id") REFERENCES "agenda_entry"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "arrival_referral_recorded_by_fk"
    FOREIGN KEY ("recorded_by_id") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  -- AG-201. «Viene referido» names where from, or it is not recorded.
  CONSTRAINT "arrival_referral_origin_not_blank" CHECK (btrim("origin") <> ''),
  CONSTRAINT "arrival_referral_reason_not_blank" CHECK (
    "reason" IS NULL OR btrim("reason") <> ''
  ),
  -- AG-201. The referral cannot be dated after the clinical day of the
  -- arrival it was recorded with, read in America/Guayaquil: a bare `::date`
  -- would use the session's zone and move the evening a day ahead.
  CONSTRAINT "arrival_referral_not_after_arrival_day" CHECK (
    "referred_on" IS NULL
    OR "referred_on" <= ("recorded_at" AT TIME ZONE 'America/Guayaquil')::date
  )
);

COMMENT ON TABLE "arrival_referral" IS
  'AG-201 (D-306 §4, D-307 §8): el paciente viene referido de otro establecimiento; origen, fecha y motivo opcionales, con quien y cuando lo registro. Una por cita. Solo insercion.';

-- AG-201. Insert-only, like its sheet (and DOC-058). What the counter wrote
-- with the arrival is what the chart shows: an origin or a reason rewritten
-- in place would change what the referral says with nobody recording who,
-- and a deleted referral would leave its sheets orphaned of their meaning.
-- Correcting or withdrawing a referral is a decision of its own (no route
-- does it), not an UPDATE nobody sees.
CREATE OR REPLACE FUNCTION arrival_referral_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'arrival_referral is insert-only: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'The referral is recorded with the arrival (AG-201) and '
                 'stays as it was recorded.';
END;
$$;

CREATE TRIGGER "trg_arrival_referral_immutable"
  BEFORE UPDATE OR DELETE ON "arrival_referral"
  FOR EACH ROW
  EXECUTE FUNCTION arrival_referral_insert_only();

CREATE TRIGGER "trg_arrival_referral_no_truncate"
  BEFORE TRUNCATE ON "arrival_referral"
  FOR EACH STATEMENT
  EXECUTE FUNCTION arrival_referral_insert_only();

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. AG-202. The referral sheet
-- ═══════════════════════════════════════════════════════════════════════════
--
-- In the database, like the images of the documents (D-A-015): the clinic has
-- no object store in use and a new one is infrastructure (D-307 §8). A 10 MB
-- sheet goes out of line through TOAST, so the queries that do not ask for the
-- bytes do not read them.
--
-- The current sheet is the LAST row of its referral: uploading another one
-- inserts, and the previous stays (insert-only, as DOC-058).
CREATE TABLE "arrival_referral_attachment" (
  "id"             UUID           NOT NULL DEFAULT uuidv7(),
  "referral_id"    UUID           NOT NULL,
  "mime_type"      VARCHAR(32)    NOT NULL,
  "bytes"          BYTEA          NOT NULL,
  "byte_size"      INTEGER        NOT NULL,
  "sha256"         CHAR(64)       NOT NULL,
  "uploaded_by_id" UUID           NOT NULL,
  "uploaded_at"    TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "arrival_referral_attachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "arrival_referral_attachment_referral_fk"
    FOREIGN KEY ("referral_id") REFERENCES "arrival_referral"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "arrival_referral_attachment_uploaded_by_fk"
    FOREIGN KEY ("uploaded_by_id") REFERENCES "app_user"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  -- AG-202. The three formats the bytes are recognised as, and nothing else:
  -- never HTML, SVG or anything a browser would run.
  CONSTRAINT "arrival_referral_attachment_mime_type_allowed" CHECK (
    "mime_type" IN ('application/pdf', 'image/jpeg', 'image/png')
  ),
  -- AG-202. Up to 10 MB (10 485 760 bytes), never empty, and the stored size
  -- is the size of the stored bytes: a derived column that may lie is worse
  -- than none.
  CONSTRAINT "arrival_referral_attachment_byte_size_is_consistent" CHECK (
    "byte_size" = octet_length("bytes")
    AND "byte_size" > 0
    AND "byte_size" <= 10485760
  ),
  CONSTRAINT "arrival_referral_attachment_sha256_format" CHECK (
    "sha256" ~ '^[0-9a-f]{64}$'
  )
);

CREATE INDEX "arrival_referral_attachment_by_referral"
  ON "arrival_referral_attachment" ("referral_id", "uploaded_at", "id");

COMMENT ON TABLE "arrival_referral_attachment" IS
  'AG-202 (D-307 §8): la hoja de referencia, PDF, JPEG o PNG de hasta 10 MB reconocida por su contenido. La vigente es la ultima. Solo insercion.';

-- AG-202, as DOC-058. A sheet that changed in place would change what the
-- referral says with nothing recording it.
CREATE OR REPLACE FUNCTION arrival_referral_attachment_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'arrival_referral_attachment is insert-only: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Replacing the referral sheet means inserting a new row (AG-202): '
                 'the previous one stays as it was uploaded.';
END;
$$;

CREATE TRIGGER "trg_arrival_referral_attachment_immutable"
  BEFORE UPDATE OR DELETE ON "arrival_referral_attachment"
  FOR EACH ROW
  EXECUTE FUNCTION arrival_referral_attachment_insert_only();

CREATE TRIGGER "trg_arrival_referral_attachment_no_truncate"
  BEFORE TRUNCATE ON "arrival_referral_attachment"
  FOR EACH STATEMENT
  EXECUTE FUNCTION arrival_referral_attachment_insert_only();

COMMIT;
