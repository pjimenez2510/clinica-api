-- BI-355 (D-362 §1, aprobada el 23-11-2026). Cada descarga del CSV de saldos
-- deja una fila EXPORT en la bitácora con sus filtros y su número de filas en
-- `after`. Ningún dato de paciente ni de pagador: sólo la sede pedida, el tipo
-- de pagador y cuántas filas salieron. Por eso el recurso entra en la lista de
-- los que pueden llevar carga; los clínicos siguen fuera.
ALTER TABLE "access_audit" DROP CONSTRAINT "access_audit_payload_only_for_declared_resources";
ALTER TABLE "access_audit" ADD CONSTRAINT "access_audit_payload_only_for_declared_resources"
  CHECK (("before" IS NULL AND "after" IS NULL) OR "resource_type" IN (
    'configuration', 'staff', 'organization', 'auth',
    'billable_service', 'billable_service_category', 'price', 'payer',
    'exam_definition', 'analyte_definition', 'payment_method',
    'role_discount_limit', 'service', 'service_exam', 'receivables_report'));
