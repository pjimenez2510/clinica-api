-- prescription_item_continuous_use
--
-- Escrito a mano. `prisma migrate dev` está prohibido en este
-- repositorio: propone borrar las columnas generadas, los índices GIN y
-- BRIN, los índices únicos parciales y los disparadores, porque
-- schema.prisma no puede describirlos. Ver scripts/new-migration.mts.
--
-- PR-123, PR-124 (D-293 §6). Una línea de receta puede llevar como duración
-- «Uso continuo» en lugar de días: un tratamiento crónico (la levotiroxina
-- de L13) no dura un número de días que alguien tenga que inventar. La
-- cantidad a dispensar (`quantity`, PR-030) la escribe el médico y la exige
-- el contrato al componer, como siempre.
--
-- Lo que la base garantiza:
--   - una línea de uso continuo no lleva días (`duration_days IS NULL`): las
--     dos duraciones a la vez son una contradicción que alguien escribió, y
--     el papel no debe elegir cuál creer (el argumento de PR-105);
--   - «Dosis única» no es de uso continuo: una dosis única no dura.
--
-- `DEFAULT false` y `NOT NULL`: las líneas guardadas antes son de días (o de
-- dosis única) y siguen igual. Añadir una columna con un valor constante no
-- reescribe filas ni dispara `prescription_item_frozen`, así que las líneas
-- de una receta emitida no se tocan.

ALTER TABLE "prescription_item"
  ADD COLUMN "continuous_use" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "prescription_item"
  ADD CONSTRAINT "prescription_item_continuous_use_without_days"
  CHECK (NOT "continuous_use" OR "duration_days" IS NULL);

ALTER TABLE "prescription_item"
  ADD CONSTRAINT "prescription_item_continuous_use_not_single_dose"
  CHECK (NOT "continuous_use" OR "frequency_code" IS DISTINCT FROM 'SINGLE_DOSE');
