-- BI-355 (D-362 §1, aprobada el 23-11-2026). Cada descarga del CSV de saldos
-- deja una fila EXPORT en la bitácora con sus filtros y su número de filas en
-- `after`. Ningún dato de paciente ni de pagador: sólo la sede pedida, las
-- sedes que cubrió, el tipo de pagador y cuántas filas salieron. Por eso el
-- recurso entra en la lista de los que pueden llevar carga; los clínicos siguen
-- fuera. Y la base, no un comentario, limita lo que esa carga puede decir: sin
-- `before`, y en `after` sólo esas cuatro claves. La tabla es de solo inserción
-- y no se purga: una fila con deudores dentro no se podría corregir nunca.
ALTER TABLE "access_audit" DROP CONSTRAINT "access_audit_payload_only_for_declared_resources";
ALTER TABLE "access_audit" ADD CONSTRAINT "access_audit_payload_only_for_declared_resources"
  CHECK (("before" IS NULL AND "after" IS NULL) OR "resource_type" IN (
    'configuration', 'staff', 'organization', 'auth',
    'billable_service', 'billable_service_category', 'price', 'payer',
    'exam_definition', 'analyte_definition', 'payment_method',
    'role_discount_limit', 'service', 'service_exam', 'receivables_report'));

ALTER TABLE "access_audit" ADD CONSTRAINT "access_audit_receivables_export_payload"
  CHECK ("resource_type" <> 'receivables_report' OR (
    "before" IS NULL
    AND ("after" IS NULL OR (
      jsonb_typeof("after") = 'object'
      AND ("after" - ARRAY['siteId', 'sites', 'payerKind', 'rows']) = '{}'::jsonb))));

COMMENT ON CONSTRAINT "access_audit_payload_only_for_declared_resources"
  ON "access_audit" IS
  'D-017, D-150 (AD-10), D-362 §1. Lista blanca de tipos de recurso que pueden '
  'llevar valor anterior y posterior: configuración, administración y la '
  'descarga de saldos (receivables_report). Ningún recurso de paciente: esta '
  'tabla vigila quién mira la historia, es de solo inserción y no se purga.';
COMMENT ON CONSTRAINT "access_audit_receivables_export_payload"
  ON "access_audit" IS
  'BI-355 (D-362 §1). La fila de una descarga del CSV de saldos sólo dice sus '
  'filtros y cuántas filas salieron: ningún deudor.';
