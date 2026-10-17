-- evaluation_kit
--
-- TM-031 to TM-048 (REQ-190, D-270 §2–§3). The kit of the evaluation with
-- doctors: simulated consultations from a script, all with the assistant.
-- What each doctor answers (their typing speed, the SUS and the NASA-TLX), the
-- blind review of a second doctor and the cases the command booked. Everything
-- per person is deleted when the evaluation closes (TM-048, D-270 §4), so
-- nothing here is versioned (`record_version`): a copy would keep it.

-- TM-031. The design is chosen when the evaluation opens and never changes.
ALTER TABLE "task_timing_evaluation"
  ADD COLUMN "design" VARCHAR(16) NOT NULL DEFAULT 'CROSSOVER',
  ADD CONSTRAINT "task_timing_evaluation_design_known"
    CHECK ("design" IN ('CROSSOVER', 'ASSISTED_ONLY'));

CREATE FUNCTION "task_timing_evaluation_design_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."design" IS DISTINCT FROM OLD."design" THEN
    RAISE EXCEPTION 'the design of an evaluation does not change (TM-031)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "trg_task_timing_evaluation_design_is_fixed"
  BEFORE UPDATE OF "design" ON "task_timing_evaluation"
  FOR EACH ROW EXECUTE FUNCTION "task_timing_evaluation_design_is_fixed"();

-- TM-036. What is compared of a script, copied from its libreto so the API
-- reads no file of the repository. Invented consultations: no person.
CREATE TABLE "evaluation_script" (
  "code"     VARCHAR(8)   NOT NULL,
  "title"    VARCHAR(160) NOT NULL,
  -- [{ "section": ..., "fact": ... }] in the libreto's order (TM-043, TM-044).
  "facts"    JSONB        NOT NULL,
  -- { problems, prescription, notPrescribed, prescriptionOptional, exams, certificate }.
  "expected" JSONB        NOT NULL,
  -- What the reviewer judges against (TM-043): what the patient said, the
  -- nurse's signs and the exam findings, as the actor sheet gives them.
  "scenario" JSONB        NOT NULL,
  CONSTRAINT "evaluation_script_pkey" PRIMARY KEY ("code"),
  CONSTRAINT "evaluation_script_code_shape" CHECK ("code" ~ '^L[0-9]{2}$'),
  CONSTRAINT "evaluation_script_facts_list"
    CHECK (jsonb_typeof("facts") = 'array' AND jsonb_array_length("facts") BETWEEN 1 AND 40)
);

-- TM-033, TM-034. One case: a script booked for a doctor on a day.
-- The id is random (v4), not uuidv7: its time would tell the reviewer the day,
-- and the day the doctor (TM-042).
CREATE TABLE "evaluation_case" (
  "id"                   UUID        NOT NULL DEFAULT gen_random_uuid(),
  "evaluation_id"        UUID        NOT NULL,
  "practitioner_user_id" UUID        NOT NULL,
  "clinical_date"        DATE        NOT NULL,
  "script_code"          VARCHAR(8)  NOT NULL,
  "position"             SMALLINT    NOT NULL,
  "practice"             BOOLEAN     NOT NULL,
  "patient_id"           UUID        NOT NULL,
  "agenda_entry_id"      UUID        NOT NULL,
  CONSTRAINT "evaluation_case_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "evaluation_case_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_case_practitioner_user_id_fkey" FOREIGN KEY ("practitioner_user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_case_script_code_fkey" FOREIGN KEY ("script_code")
    REFERENCES "evaluation_script" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_case_patient_id_fkey" FOREIGN KEY ("patient_id")
    REFERENCES "patient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_case_agenda_entry_id_fkey" FOREIGN KEY ("agenda_entry_id")
    REFERENCES "agenda_entry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_case_position_range" CHECK ("position" BETWEEN 1 AND 40),
  CONSTRAINT "evaluation_case_one_script_a_day"
    UNIQUE ("evaluation_id", "practitioner_user_id", "clinical_date", "script_code"),
  CONSTRAINT "evaluation_case_one_position_a_day"
    UNIQUE ("evaluation_id", "practitioner_user_id", "clinical_date", "position"),
  CONSTRAINT "evaluation_case_agenda_entry_once" UNIQUE ("agenda_entry_id")
);

-- TM-037, TM-038. Only the figure, never the text typed.
CREATE TABLE "evaluation_typing_test" (
  "evaluation_id"    UUID           NOT NULL,
  "user_id"          UUID           NOT NULL,
  "words_per_minute" NUMERIC(5, 1)  NOT NULL,
  "taken_at"         TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "evaluation_typing_test_pkey" PRIMARY KEY ("evaluation_id", "user_id"),
  CONSTRAINT "evaluation_typing_test_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_typing_test_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_typing_test_wpm_range"
    CHECK ("words_per_minute" >= 0 AND "words_per_minute" <= 250)
);

-- TM-040. Ten SUS items (1–5), six NASA-TLX scales (0–100 in steps of 5).
CREATE TABLE "evaluation_questionnaire" (
  "evaluation_id"           UUID           NOT NULL,
  "user_id"                 UUID           NOT NULL,
  "sus"                     SMALLINT[]     NOT NULL,
  "tlx"                     SMALLINT[]     NOT NULL,
  "perceived_minutes_saved" SMALLINT,
  "answered_at"             TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "evaluation_questionnaire_pkey" PRIMARY KEY ("evaluation_id", "user_id"),
  CONSTRAINT "evaluation_questionnaire_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_questionnaire_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- `array_position(..., NULL)` catches a NULL item, which `<@` would let pass.
  CONSTRAINT "evaluation_questionnaire_sus_items"
    CHECK (cardinality("sus") = 10 AND array_position("sus", NULL) IS NULL
           AND "sus" <@ ARRAY[1, 2, 3, 4, 5]::SMALLINT[]),
  CONSTRAINT "evaluation_questionnaire_tlx_scales"
    CHECK (cardinality("tlx") = 6 AND array_position("tlx", NULL) IS NULL
           AND "tlx" <@ ARRAY[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]::SMALLINT[]),
  CONSTRAINT "evaluation_questionnaire_perceived_range"
    CHECK ("perceived_minutes_saved" IS NULL OR "perceived_minutes_saved" BETWEEN -60 AND 120)
);

-- TM-044. The blind review: a verdict per key fact, in the script's order, and
-- the reduced PDQI-9 (thorough, accurate, free of invention; 1–5).
CREATE TABLE "evaluation_review" (
  "case_id"           UUID           NOT NULL,
  "reviewer_user_id"  UUID           NOT NULL,
  "facts"             VARCHAR(10)[]  NOT NULL,
  "thorough"          SMALLINT       NOT NULL,
  "accurate"          SMALLINT       NOT NULL,
  "free_of_invention" SMALLINT       NOT NULL,
  "reviewed_at"       TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "evaluation_review_pkey" PRIMARY KEY ("case_id", "reviewer_user_id"),
  CONSTRAINT "evaluation_review_case_id_fkey" FOREIGN KEY ("case_id")
    REFERENCES "evaluation_case" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "evaluation_review_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "evaluation_review_verdicts"
    CHECK (cardinality("facts") BETWEEN 1 AND 40 AND array_position("facts", NULL) IS NULL
           AND "facts" <@ ARRAY['PRESENT', 'ABSENT', 'INCORRECT']::VARCHAR(10)[]),
  CONSTRAINT "evaluation_review_pdqi_range"
    CHECK ("thorough" BETWEEN 1 AND 5 AND "accurate" BETWEEN 1 AND 5
           AND "free_of_invention" BETWEEN 1 AND 5)
);

-- TM-044. Nobody reviews a case they attended: the base says so too.
CREATE FUNCTION "evaluation_review_not_own_case"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "evaluation_case" c
              WHERE c."id" = NEW."case_id"
                AND c."practitioner_user_id" = NEW."reviewer_user_id") THEN
    RAISE EXCEPTION 'a doctor does not review a case they attended (TM-044)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "trg_evaluation_review_not_own_case"
  BEFORE INSERT OR UPDATE ON "evaluation_review"
  FOR EACH ROW EXECUTE FUNCTION "evaluation_review_not_own_case"();

-- TM-029, TM-048. Nothing per person is added to a closed evaluation.
CREATE FUNCTION "evaluation_kit_evaluation_is_open"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  evaluation UUID;
BEGIN
  IF TG_TABLE_NAME = 'evaluation_review' THEN
    SELECT c."evaluation_id" INTO evaluation FROM "evaluation_case" c WHERE c."id" = NEW."case_id";
  ELSE
    evaluation := NEW."evaluation_id";
  END IF;
  -- FOR SHARE waits for a close in flight (it holds the row FOR UPDATE) and
  -- then reads it closed, as TM-029 does: nothing slips in after the delete.
  PERFORM 1 FROM "task_timing_evaluation" e
    WHERE e."id" = evaluation AND e."closed_at" IS NULL
      FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the evaluation is closed (TM-048)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "trg_evaluation_case_evaluation_is_open"
  BEFORE INSERT ON "evaluation_case"
  FOR EACH ROW EXECUTE FUNCTION "evaluation_kit_evaluation_is_open"();
CREATE TRIGGER "trg_evaluation_typing_test_evaluation_is_open"
  BEFORE INSERT ON "evaluation_typing_test"
  FOR EACH ROW EXECUTE FUNCTION "evaluation_kit_evaluation_is_open"();
CREATE TRIGGER "trg_evaluation_questionnaire_evaluation_is_open"
  BEFORE INSERT ON "evaluation_questionnaire"
  FOR EACH ROW EXECUTE FUNCTION "evaluation_kit_evaluation_is_open"();
CREATE TRIGGER "trg_evaluation_review_evaluation_is_open"
  BEFORE INSERT ON "evaluation_review"
  FOR EACH ROW EXECUTE FUNCTION "evaluation_kit_evaluation_is_open"();
