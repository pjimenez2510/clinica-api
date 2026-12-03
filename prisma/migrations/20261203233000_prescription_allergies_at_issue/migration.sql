-- PR-136 (D-412 B, 03-12-2026). La receta CONGELA lo que dijo de las alergias
-- al emitirse, como congela sus diagnósticos (PR-026). Antes las leía de la
-- ficha al pedir el documento: reimpresa después de confirmar una alergia
-- perdía «(sin confirmar)», y salía con una alergia registrada después.
--
-- La copia la compone la APLICACIÓN dentro de la transacción de la emisión, y
-- no la base: la regla de un «sin alergias conocidas» en pie
-- (`findStandingAllergyAbsence`) vive en una sola función (D-157.2) y una
-- segunda copia en SQL es como la pantalla y el papel acaban diciendo cosas
-- distintas. La base garantiza lo que sí puede: que una emisión la trae, que un
-- borrador no la tiene y —con `prescription_frozen`— que no cambia después.
--
-- Las recetas emitidas antes de esta migración quedan SIN copia y siguen
-- leyendo la ficha de hoy (PR-137): no hay producción y nadie guardó lo que
-- dijeron entonces; inventarlo sería peor que no tenerlo.
BEGIN;

ALTER TABLE "prescription" ADD COLUMN IF NOT EXISTS "allergies_at_issue" JSONB;

ALTER TABLE "prescription"
  DROP CONSTRAINT IF EXISTS "prescription_allergies_only_when_issued";
ALTER TABLE "prescription"
  ADD CONSTRAINT "prescription_allergies_only_when_issued"
  CHECK (("issued_at" IS NOT NULL OR "allergies_at_issue" IS NULL)
         AND ("allergies_at_issue" IS NULL
              OR (jsonb_typeof("allergies_at_issue") = 'object'
                  AND jsonb_typeof("allergies_at_issue" -> 'allergies') = 'array')));

-- Una emisión desde ahora la trae. Sólo en el paso a emitida (o un INSERT ya
-- emitido): las emitidas antes de esta migración no la tienen y no se tocan.
-- Un borrador con instante de emisión no es una emisión: lo rechaza
-- `prescription_issued_coherence` (PR-003) con su propio código, y este
-- disparador, que corre antes que el CHECK, no se lo pisa.
CREATE OR REPLACE FUNCTION prescription_allergies_required_at_issue()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.issued_at IS NOT NULL
     AND NEW.status NOT IN ('DRAFT', 'DISCARDED')
     AND (TG_OP = 'INSERT' OR OLD.issued_at IS NULL)
     AND NEW.allergies_at_issue IS NULL THEN
    RAISE EXCEPTION
      'prescription_allergies_required_at_issue: an issued receta keeps what it said of the allergies'
      USING ERRCODE = 'integrity_constraint_violation',
            HINT = 'PR-136. Compose the allergy record in the issue''s transaction.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "prescription_allergies_required_at_issue" ON "prescription";
CREATE TRIGGER "prescription_allergies_required_at_issue"
  BEFORE INSERT OR UPDATE ON "prescription"
  FOR EACH ROW
  EXECUTE FUNCTION prescription_allergies_required_at_issue();

COMMIT;
