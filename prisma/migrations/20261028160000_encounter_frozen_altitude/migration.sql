-- encounter_frozen_altitude
--
-- Written by hand. `prisma migrate dev` is forbidden in this repository: it
-- proposes dropping the generated columns, the GIN and BRIN indexes, the
-- partial unique indexes and the triggers, because schema.prisma cannot
-- describe them. See scripts/new-migration.mts.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- EN-312, D-309 §8. The altitude a taking is read with is frozen on the
-- attention, like the age (EN-008)
-- ═══════════════════════════════════════════════════════════════════════════
--
-- Until now the saturation of every taking was read with the altitude its
-- site has TODAY: a site moved from Guayaquil to Quito would have its old
-- takings read with 2 850 m and their hypoxaemias hidden. The author chose to
-- freeze it (28-10-2026).
--
-- `trg_encounter_freeze_altitude` copies the site's altitude BEFORE INSERT,
-- whatever the application sends; `trg_encounter_altitude_frozen` refuses an
-- UPDATE that changes it. NULL stays NULL: an attention opened while its site
-- had no altitude is read with the sea-level cuts, which mark more (D-309 §3).
--
-- DATA: every existing attention takes the altitude its site has now, which is
-- the one it was already being read with: nothing on screen changes today.
-- Afterwards: pnpm migrations:check && pnpm db:deploy

ALTER TABLE "encounter" ADD COLUMN "site_altitude_meters" INTEGER;

UPDATE "encounter" AS e
   SET "site_altitude_meters" = s."altitude_meters"
  FROM "site" AS s
 WHERE s."id" = e."site_id"
   AND s."altitude_meters" IS NOT NULL;

CREATE OR REPLACE FUNCTION encounter_freeze_altitude()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- An UPDATE that names the same site is not a move: the frozen value stays.
  IF TG_OP = 'UPDATE' AND NEW."site_id" IS NOT DISTINCT FROM OLD."site_id" THEN
    NEW."site_altitude_meters" := OLD."site_altitude_meters";
    RETURN NEW;
  END IF;
  SELECT s."altitude_meters" INTO NEW."site_altitude_meters"
    FROM "site" AS s
   WHERE s."id" = NEW."site_id";
  RETURN NEW;
END;
$$;

-- Also when the attention changes site (no code does it today; review m2): a
-- correction of the site takes the altitude of the site it now names.
CREATE TRIGGER trg_encounter_freeze_altitude
  BEFORE INSERT OR UPDATE OF "site_id" ON "encounter"
  FOR EACH ROW EXECUTE FUNCTION encounter_freeze_altitude();

CREATE OR REPLACE FUNCTION encounter_altitude_frozen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."site_altitude_meters" IS DISTINCT FROM OLD."site_altitude_meters"
     AND NEW."site_id" IS NOT DISTINCT FROM OLD."site_id" THEN
    RAISE EXCEPTION 'La altitud congelada de una atención no cambia (EN-312)'
      USING ERRCODE = 'check_violation',
            HINT = 'Una sede que se muda es una sede nueva: la altitud se lee de la atención.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_encounter_altitude_frozen
  BEFORE UPDATE OF "site_altitude_meters"
  ON "encounter"
  FOR EACH ROW EXECUTE FUNCTION encounter_altitude_frozen();
