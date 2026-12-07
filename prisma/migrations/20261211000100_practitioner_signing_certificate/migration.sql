-- practitioner_signing_certificate
--
-- Escrito a mano (scripts/new-migration.mts).
--
-- DOC-135 a DOC-142, ADR-019, D-446 §1. El .p12 de cada profesional, cifrado
-- con la clave maestra de ADR-004; la clave del .p12 NO se guarda (DOC-136):
-- no hay columna para ella. La cadena es pública y va en claro.

CREATE TABLE "practitioner_signing_certificate" (
  "id"               UUID NOT NULL DEFAULT uuidv7(),
  "user_id"          UUID NOT NULL,
  "holder_name"      VARCHAR(200) NOT NULL,
  "subject"          VARCHAR(500) NOT NULL,
  "issuer"           VARCHAR(500) NOT NULL,
  "serial_number"    VARCHAR(128) NOT NULL,
  "not_before"       TIMESTAMPTZ(6) NOT NULL,
  "not_after"        TIMESTAMPTZ(6) NOT NULL,
  "encrypted_pkcs12" BYTEA NOT NULL,
  "kdf_salt"         BYTEA NOT NULL,
  "chain_pem"        TEXT NOT NULL DEFAULT '',
  "chain_complete"   BOOLEAN NOT NULL,
  "active"           BOOLEAN NOT NULL DEFAULT true,
  "deactivated_at"   TIMESTAMPTZ(6),
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "practitioner_signing_certificate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "practitioner_signing_certificate_user_fk" FOREIGN KEY ("user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "practitioner_signing_certificate_validity"
    CHECK ("not_before" < "not_after"),
  -- Vigente sin fecha de baja, retirado con ella: nunca a medias.
  CONSTRAINT "practitioner_signing_certificate_deactivation"
    CHECK ("active" = ("deactivated_at" IS NULL))
);

-- DOC-135. Uno vigente por profesional.
CREATE UNIQUE INDEX "practitioner_signing_certificate_one_active"
  ON "practitioner_signing_certificate" ("user_id") WHERE "active";

-- DOC-137. Un certificado retirado se conserva: los PDF firmados lo
-- referencian. Lo único que cambia, una vez, es dejar de estar vigente.
CREATE OR REPLACE FUNCTION trg_practitioner_signing_certificate_is_kept()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'practitioner_signing_certificate_is_never_deleted'
      USING HINT = 'Un certificado retirado se conserva inactivo.';
  END IF;

  IF NEW."user_id"          IS DISTINCT FROM OLD."user_id"
  OR NEW."holder_name"      IS DISTINCT FROM OLD."holder_name"
  OR NEW."subject"          IS DISTINCT FROM OLD."subject"
  OR NEW."issuer"           IS DISTINCT FROM OLD."issuer"
  OR NEW."serial_number"    IS DISTINCT FROM OLD."serial_number"
  OR NEW."not_before"       IS DISTINCT FROM OLD."not_before"
  OR NEW."not_after"        IS DISTINCT FROM OLD."not_after"
  OR NEW."encrypted_pkcs12" IS DISTINCT FROM OLD."encrypted_pkcs12"
  OR NEW."kdf_salt"         IS DISTINCT FROM OLD."kdf_salt"
  OR NEW."chain_pem"        IS DISTINCT FROM OLD."chain_pem"
  OR NEW."chain_complete"   IS DISTINCT FROM OLD."chain_complete"
  OR NEW."created_at"       IS DISTINCT FROM OLD."created_at"
  OR (OLD."active" = false AND NEW."active" = true) THEN
    RAISE EXCEPTION 'practitioner_signing_certificate_is_kept'
      USING HINT = 'Sólo se puede retirar, una vez.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_practitioner_signing_certificate_is_kept"
  BEFORE UPDATE OR DELETE ON "practitioner_signing_certificate"
  FOR EACH ROW EXECUTE FUNCTION trg_practitioner_signing_certificate_is_kept();

-- DOC-138, DOC-142. La firma del PDF archivado: todo o nada, con el nivel
-- logrado. `IN` admite NULL, de ahí el IS NOT NULL explícito.
ALTER TABLE "document_render"
  ADD COLUMN "signature_certificate_id" UUID,
  ADD COLUMN "signature_level"          VARCHAR(16),
  ADD COLUMN "signature_timestamp"      TIMESTAMPTZ(6),
  ADD COLUMN "signature_tsa"            VARCHAR(200),
  ADD CONSTRAINT "document_render_signature_certificate_fk"
    FOREIGN KEY ("signature_certificate_id")
    REFERENCES "practitioner_signing_certificate" ("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "document_render_signature_all_or_none" CHECK (
    (
      "signature_certificate_id" IS NULL
      AND "signature_level" IS NULL
      AND "signature_timestamp" IS NULL
      AND "signature_tsa" IS NULL
    ) OR (
      "signature_certificate_id" IS NOT NULL
      AND "signature_level" IS NOT NULL
      AND "signature_level" IN ('PAdES-B-T', 'PAdES-B-LT')
      AND "signature_timestamp" IS NOT NULL
      AND "signature_tsa" IS NOT NULL
    )
  );

CREATE INDEX "document_render_by_signature_certificate"
  ON "document_render" ("signature_certificate_id")
  WHERE "signature_certificate_id" IS NOT NULL;
