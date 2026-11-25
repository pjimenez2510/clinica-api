-- AU-072 (OWASP API1:2023). An attention and its appointment are of ONE site.
--
-- `encounter_matches_appointment` compared only the patient, so an attention
-- opened at Norte could name an appointment of Sur: it was then the live
-- attention of that appointment (`encounter_one_live_per_agenda_entry` keeps
-- Sur's practitioner from opening theirs) and the close wrote Sur's row.
--
-- The refusal is the one an appointment that does not exist already gets, so
-- the answer tells nothing about another site's appointments.
CREATE OR REPLACE FUNCTION encounter_matches_appointment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_patient uuid;
  v_site uuid;
BEGIN
  IF NEW.agenda_entry_id IS NULL THEN RETURN NEW; END IF;

  SELECT patient_id, site_id INTO v_patient, v_site
    FROM agenda_entry WHERE id = NEW.agenda_entry_id;
  IF v_patient IS DISTINCT FROM NEW.patient_id
     OR v_site IS DISTINCT FROM NEW.site_id THEN
    RAISE EXCEPTION 'encounter patient or site does not match the appointment'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER trg_encounter_matches_appointment ON encounter;
CREATE TRIGGER trg_encounter_matches_appointment
  BEFORE INSERT OR UPDATE OF agenda_entry_id, patient_id, site_id ON encounter
  FOR EACH ROW EXECUTE FUNCTION encounter_matches_appointment();

-- AU-072. The account of an attention is opened at the attention's site.
--
-- `POST /billing/sites/{Norte}/accounts` checked only the site of the path:
-- with `encounterId` of an attention of Sur it opened an account at Norte on
-- it, and settling that account closed Sur's attention
-- (`trg_patient_account_closes_its_encounter`). BEFORE the foreign key: an
-- attention that does not exist gets the same refusal.
CREATE FUNCTION patient_account_matches_encounter_site()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE v_site uuid;
BEGIN
  IF NEW.encounter_id IS NULL THEN RETURN NEW; END IF;

  SELECT site_id INTO v_site FROM encounter WHERE id = NEW.encounter_id;
  IF v_site IS DISTINCT FROM NEW.site_id THEN
    RAISE EXCEPTION 'patient account site does not match its encounter'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_patient_account_matches_encounter_site
  BEFORE INSERT OR UPDATE OF encounter_id, site_id ON patient_account
  FOR EACH ROW EXECUTE FUNCTION patient_account_matches_encounter_site();
