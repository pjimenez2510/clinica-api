-- DOC-139, DOC-142 (revisión de feat/firma-pades). Lo que el servicio
-- comprueba al firmar, garantizado también por la base: una firma archivada
-- es del certificado de QUIEN emitió el PDF, sólo de un certificado médico,
-- sellada dentro de la vigencia del certificado, y nunca de un certificado
-- médico anulado.
--
-- La anulación llega por un UPDATE de `medical_certificate`; el FOR SHARE de
-- aquí la ordena con este INSERT: si la anulación confirmó antes, se lee
-- anulado y se rechaza; si no, espera a que este PDF quede archivado y lo
-- reemplaza por el anulado (DOC-109). Sin esto, firmar abre una ventana de
-- segundos (TSA, OCSP) en que el PDF firmado se archivaba sin «ANULADO».
CREATE OR REPLACE FUNCTION trg_document_render_signature_belongs()
RETURNS TRIGGER AS $$
DECLARE
  signer RECORD;
  annulled TIMESTAMPTZ;
BEGIN
  IF NEW."signature_certificate_id" IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW."kind" IS DISTINCT FROM 'MEDICAL_CERTIFICATE' OR NEW."certificate_id" IS NULL THEN
    RAISE EXCEPTION 'document_render_signature_only_medical_certificate'
      USING HINT = 'Sólo el certificado médico se firma electrónicamente.';
  END IF;

  SELECT "user_id", "not_before", "not_after" INTO signer
    FROM "practitioner_signing_certificate"
   WHERE "id" = NEW."signature_certificate_id";

  IF signer."user_id" IS DISTINCT FROM NEW."issued_by_id" THEN
    RAISE EXCEPTION 'document_render_signature_not_of_issuer'
      USING HINT = 'La firma es del certificado de quien emite el PDF.';
  END IF;

  IF NEW."signature_timestamp" < signer."not_before"
  OR NEW."signature_timestamp" >= signer."not_after" THEN
    RAISE EXCEPTION 'document_render_signature_outside_validity'
      USING HINT = 'El sello de tiempo cae fuera de la vigencia del certificado.';
  END IF;

  SELECT "revoked_at" INTO annulled
    FROM "medical_certificate"
   WHERE "id" = NEW."certificate_id"
     FOR SHARE;

  IF annulled IS NOT NULL THEN
    RAISE EXCEPTION 'document_render_signature_of_annulled'
      USING HINT = 'Un certificado médico anulado no se firma.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_document_render_signature_belongs"
  BEFORE INSERT ON "document_render"
  FOR EACH ROW EXECUTE FUNCTION trg_document_render_signature_belongs();

-- DOC-137. La fecha de baja de uno ya retirado tampoco se reescribe, y la
-- tabla no se vacía con TRUNCATE (que no dispara los de fila).
CREATE OR REPLACE FUNCTION trg_practitioner_signing_certificate_is_kept()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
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
  OR (OLD."active" = false AND NEW."active" = true)
  OR (OLD."active" = false AND NEW."deactivated_at" IS DISTINCT FROM OLD."deactivated_at") THEN
    RAISE EXCEPTION 'practitioner_signing_certificate_is_kept'
      USING HINT = 'Sólo se puede retirar, una vez.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_practitioner_signing_certificate_never_truncated"
  BEFORE TRUNCATE ON "practitioner_signing_certificate"
  FOR EACH STATEMENT EXECUTE FUNCTION trg_practitioner_signing_certificate_is_kept();
