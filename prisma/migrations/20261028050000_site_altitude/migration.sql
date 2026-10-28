-- OR-058, D-308. The site's altitude in metres above sea level: the oxygen
-- saturation of a taking there is classified with it (EN-310). NULL is a site
-- created before this column, until administration writes it; the API asks for
-- it on every new site. Ecuador has no inhabited place below the sea or above
-- 5 000 m.
ALTER TABLE "site" ADD COLUMN "altitude_meters" INTEGER;

ALTER TABLE "site"
  ADD CONSTRAINT "site_altitude_meters_range"
  CHECK ("altitude_meters" IS NULL OR "altitude_meters" BETWEEN 0 AND 5000);
