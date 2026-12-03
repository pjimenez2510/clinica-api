-- EN-330 (D-397 B, 03-12-2026). An allergy that a prescriber ruled out and
-- that someone who does not prescribe brings back is, again, an assertion
-- nobody confirmed: it returns UNCONFIRMED, with who said it this time.
--
-- The guard of 20261203180000 kept the verification and the informant fixed
-- on every reactivation. This version admits ONE more transition, and only
-- in the same UPDATE that reactivates: CONFIRMED -> UNCONFIRMED, emptying
-- the confirmer, with an informant (the CHECK
-- `patient_allergy_verification_is_whole` already demands it). The informant
-- may change only there; an active allergy never goes back to unconfirmed.
-- Who may take that path (no `record:write`) is decided by the API: the base
-- does not know permissions.

CREATE OR REPLACE FUNCTION patient_allergy_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  same_content BOOLEAN;
  same_refutation BOOLEAN;
  same_verification BOOLEAN;
  same_informant BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."recorded_by" IS NULL THEN
      RAISE EXCEPTION 'patient_allergy must name its author'
        USING ERRCODE = 'check_violation',
              CONSTRAINT = 'patient_allergy_names_its_author';
    END IF;
    RETURN NEW;
  END IF;

  -- Nested and not one `AND`: a statement-level TRUNCATE has no OLD row.
  IF TG_OP = 'UPDATE' THEN
   IF NEW."id" = OLD."id"
     AND NEW."patient_id" = OLD."patient_id"
     AND NEW."recorded_at" = OLD."recorded_at"
     AND NEW."recorded_by" IS NOT DISTINCT FROM OLD."recorded_by"
   THEN
    same_content :=
          NEW."substance_concept_id" IS NOT DISTINCT FROM OLD."substance_concept_id"
      AND NEW."substance_text" = OLD."substance_text"
      AND NEW."reaction" IS NOT DISTINCT FROM OLD."reaction"
      AND NEW."criticality" = OLD."criticality";
    same_refutation :=
          NEW."refuted_at" IS NOT DISTINCT FROM OLD."refuted_at"
      AND NEW."refuted_notes" IS NOT DISTINCT FROM OLD."refuted_notes"
      AND NEW."refuted_by" IS NOT DISTINCT FROM OLD."refuted_by";
    same_verification :=
          NEW."verification_status" = OLD."verification_status"
      AND NEW."confirmed_by" IS NOT DISTINCT FROM OLD."confirmed_by"
      AND NEW."confirmed_at" IS NOT DISTINCT FROM OLD."confirmed_at";
    same_informant := NEW."informant" IS NOT DISTINCT FROM OLD."informant";

    -- EN-325. Confirm an active unconfirmed one, once and nothing else.
    IF OLD."verification_status" = 'UNCONFIRMED'
       AND NEW."verification_status" = 'CONFIRMED'
       AND NEW."confirmed_by" IS NOT NULL
       AND OLD."refuted_at" IS NULL
       AND same_content AND same_refutation AND same_informant THEN
      RETURN NEW;
    END IF;
    -- Refute an active one.
    IF OLD."refuted_at" IS NULL AND NEW."refuted_at" IS NOT NULL
       AND same_content AND same_verification AND same_informant THEN
      RETURN NEW;
    END IF;
    -- Reactivate a refuted one as it was (the CHECK empties reason and author).
    IF OLD."refuted_at" IS NOT NULL AND NEW."refuted_at" IS NULL
       AND same_content AND same_verification AND same_informant THEN
      RETURN NEW;
    END IF;
    -- EN-330. Reactivate a refuted CONFIRMED one as UNCONFIRMED, with who
    -- said it now and no confirmer.
    IF OLD."refuted_at" IS NOT NULL AND NEW."refuted_at" IS NULL
       AND OLD."verification_status" = 'CONFIRMED'
       AND NEW."verification_status" = 'UNCONFIRMED'
       AND NEW."informant" IS NOT NULL
       AND NEW."confirmed_by" IS NULL
       AND NEW."confirmed_at" IS NULL
       AND same_content THEN
      RETURN NEW;
    END IF;
    -- Edit what an active one says.
    IF OLD."refuted_at" IS NULL AND same_refutation AND same_verification
       AND same_informant THEN
      RETURN NEW;
    END IF;
   END IF;

    RAISE EXCEPTION 'patient_allergy cannot be modified this way: an allergy is edited while active, confirmed once, refuted once or reactivated (unconfirmed again only then), and never changes its patient or who recorded it'
      USING ERRCODE = 'insufficient_privilege',
            HINT = 'EN-224, EN-225, EN-325, EN-330. La versión anterior la guarda record_version.';
  END IF;

  RAISE EXCEPTION 'patient_allergy is never deleted: operation % is forbidden', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Una alergia no se borra: se refuta, y si fue por error se reactiva.';
END;
$$;
