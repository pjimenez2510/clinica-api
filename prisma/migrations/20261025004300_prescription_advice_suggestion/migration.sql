-- prescription_advice_suggestion
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- AS-466 (D-292). La propuesta de la receta trae, además de sus líneas, los
-- «Signos de alarma» y las «Recomendaciones no farmacológicas» que la nota
-- escribe (PR-038), cada uno con sus frases. Es una propuesta más del
-- asistente (AS-020): se guarda en `ai_suggestion` con su clase propia,
-- `prescription-advice`, y aceptada enlaza la receta a la que fue —la misma
-- columna que una línea—, nunca otro registro. Las demás clases no cambian.

ALTER TABLE "ai_suggestion" DROP CONSTRAINT "ai_suggestion_kind_known";
ALTER TABLE "ai_suggestion" ADD CONSTRAINT "ai_suggestion_kind_known" CHECK ("kind" IS NOT NULL AND "kind" IN (
  'note-section', 'diagnosis', 'prescription-item', 'order-item', 'note-question',
  'chart-allergy', 'chart-no-allergy', 'chart-history', 'prescription-advice'));

-- AS-021, AS-266, AS-466. Accepted ⇔ exactly one record, and the one its kind names.
ALTER TABLE "ai_suggestion" DROP CONSTRAINT "ai_suggestion_accepted_links_its_record";
ALTER TABLE "ai_suggestion" ADD CONSTRAINT "ai_suggestion_accepted_links_its_record" CHECK (
  CASE WHEN "status" IN ('ACCEPTED', 'ACCEPTED_WITH_CHANGES') THEN
    num_nonnulls("clinical_note_id", "encounter_diagnosis_id", "prescription_id",
                 "service_order_id", "patient_allergy_id",
                 "patient_allergy_absence_id", "patient_history_id") = 1
    AND CASE "kind"
      WHEN 'note-section'        THEN "clinical_note_id" IS NOT NULL
      WHEN 'diagnosis'           THEN "encounter_diagnosis_id" IS NOT NULL
      WHEN 'prescription-item'   THEN "prescription_id" IS NOT NULL
      WHEN 'prescription-advice' THEN "prescription_id" IS NOT NULL
      WHEN 'order-item'          THEN "service_order_id" IS NOT NULL
      WHEN 'chart-allergy'       THEN "patient_allergy_id" IS NOT NULL
      WHEN 'chart-no-allergy'    THEN "patient_allergy_absence_id" IS NOT NULL
      WHEN 'chart-history'       THEN "patient_history_id" IS NOT NULL
      ELSE false
    END
  ELSE
    num_nonnulls("clinical_note_id", "encounter_diagnosis_id", "prescription_id",
                 "service_order_id", "patient_allergy_id",
                 "patient_allergy_absence_id", "patient_history_id") = 0
  END);
