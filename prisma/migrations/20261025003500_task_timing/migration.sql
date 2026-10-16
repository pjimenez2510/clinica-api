-- task_timing
--
-- TM-001 to TM-029 (REQ-188, D-265 §3, D-270 §3 and §4). How long each task of
-- an encounter takes, with and without the assistant, during an evaluation
-- that is opened and closed.
--
-- TM-002. No column here can hold a sentence: every text column is held to a
-- closed list or to the shape of a code, so clinical text and a patient's name
-- have nowhere to go. Ported from SIGMAI's `safeMeasures`, made a guarantee of
-- the base instead of a filter in the code.
--
-- Nothing here is versioned (`record_version`): the detail is deleted when the
-- evaluation closes (D-270 §4), and a copy would keep it.

-- TM-004. The period that is measured. At most one open; while open it keeps
-- the key the CSV pseudonymises people with, and closing it deletes the key.
CREATE TABLE "task_timing_evaluation" (
  "id"            UUID           NOT NULL DEFAULT uuidv7(),
  "opened_at"     TIMESTAMPTZ(6) NOT NULL,
  "opened_by"     UUID           NOT NULL,
  "pseudonym_key" BYTEA,
  "closed_at"     TIMESTAMPTZ(6),
  "closed_by"     UUID,
  CONSTRAINT "task_timing_evaluation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_timing_evaluation_opened_by_fkey" FOREIGN KEY ("opened_by")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_evaluation_closed_by_fkey" FOREIGN KEY ("closed_by")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_evaluation_open_or_closed"
    CHECK (CASE WHEN "closed_at" IS NULL
                THEN "closed_by" IS NULL
                     AND "pseudonym_key" IS NOT NULL
                     AND octet_length("pseudonym_key") = 32
                ELSE "closed_by" IS NOT NULL
                     AND "pseudonym_key" IS NULL
                     AND "closed_at" >= "opened_at"
           END)
);

CREATE UNIQUE INDEX "task_timing_evaluation_one_open"
  ON "task_timing_evaluation" (("closed_at" IS NULL))
  WHERE "closed_at" IS NULL;

-- TM-006, TM-007. The arm each encounter fell in, drawn once by its
-- practitioner. Deleted with the rest of the detail when the evaluation closes.
CREATE TABLE "task_timing_arm" (
  "encounter_id"         UUID           NOT NULL,
  "evaluation_id"        UUID           NOT NULL,
  "practitioner_user_id" UUID           NOT NULL,
  "arm"                  VARCHAR(12)    NOT NULL,
  "drawn_at"             TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "task_timing_arm_pkey" PRIMARY KEY ("encounter_id"),
  CONSTRAINT "task_timing_arm_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_arm_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_arm_practitioner_user_id_fkey" FOREIGN KEY ("practitioner_user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_arm_arm_known" CHECK ("arm" IN ('ASSISTED', 'UNASSISTED'))
);

-- The block of two (TM-007) is counted per practitioner and evaluation.
CREATE INDEX "task_timing_arm_block_idx"
  ON "task_timing_arm" ("evaluation_id", "practitioner_user_id", "drawn_at");

-- TM-001. One successful close of a task. The person is kept only while the
-- evaluation is open, for the pseudonymised CSV; the arm is a copy of the
-- encounter's draw at the moment of the close, so the measure says by itself
-- where it fell (D-270 §3).
CREATE TABLE "task_timing" (
  "id"                  UUID           NOT NULL DEFAULT uuidv7(),
  "evaluation_id"       UUID           NOT NULL,
  "encounter_id"        UUID           NOT NULL,
  "site_id"             UUID           NOT NULL,
  "task"                VARCHAR(16)    NOT NULL,
  "role_code"           VARCHAR(40),
  "actor_user_id"       UUID           NOT NULL,
  "arm"                 VARCHAR(12),
  "assistant_available" BOOLEAN        NOT NULL,
  "assistant_used"      BOOLEAN,
  "active_ms"           INTEGER        NOT NULL,
  "elapsed_ms"          INTEGER        NOT NULL,
  "closed_at"           TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "task_timing_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_timing_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_encounter_id_fkey" FOREIGN KEY ("encounter_id")
    REFERENCES "encounter" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_site_id_fkey" FOREIGN KEY ("site_id")
    REFERENCES "site" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_actor_user_id_fkey" FOREIGN KEY ("actor_user_id")
    REFERENCES "app_user" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_task_known"
    CHECK ("task" IN ('preparation', 'note', 'diagnosis', 'prescription', 'order', 'certificate')),
  -- A role code, never a role's name: one upper-case word.
  CONSTRAINT "task_timing_role_code_is_a_code"
    CHECK ("role_code" IS NULL OR "role_code" ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  -- NULL is "not drawn" (TM-015), so a NULL passing `IN` is meant here.
  CONSTRAINT "task_timing_arm_known"
    CHECK ("arm" IS NULL OR "arm" IN ('ASSISTED', 'UNASSISTED')),
  -- TM-017. The certificate leaves no attempt, so "used" is unknown for it
  -- and known for every other task.
  CONSTRAINT "task_timing_used_known"
    CHECK (("task" = 'certificate') = ("assistant_used" IS NULL)),
  -- TM-012. Active time is part of the elapsed time, and a day is the ceiling.
  CONSTRAINT "task_timing_durations"
    CHECK ("active_ms" >= 0 AND "active_ms" <= "elapsed_ms" AND "elapsed_ms" <= 86400000)
);

CREATE INDEX "task_timing_evaluation_site_idx" ON "task_timing" ("evaluation_id", "site_id");
CREATE INDEX "task_timing_encounter_idx" ON "task_timing" ("encounter_id");

-- TM-027 to TM-029. What is left of a closed evaluation: per site (and once
-- for the whole clinic, `site_id` NULL), task and arm. No person, no encounter.
CREATE TABLE "task_timing_total" (
  "id"              UUID             NOT NULL DEFAULT uuidv7(),
  "evaluation_id"   UUID             NOT NULL,
  "site_id"         UUID,
  "task"            VARCHAR(16)      NOT NULL,
  "arm"             VARCHAR(12)      NOT NULL,
  "encounters"      INTEGER          NOT NULL,
  "used_encounters" INTEGER,
  "median_ms"       DOUBLE PRECISION NOT NULL,
  "p90_ms"          DOUBLE PRECISION NOT NULL,
  CONSTRAINT "task_timing_total_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_timing_total_evaluation_id_fkey" FOREIGN KEY ("evaluation_id")
    REFERENCES "task_timing_evaluation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_total_site_id_fkey" FOREIGN KEY ("site_id")
    REFERENCES "site" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_timing_total_task_known"
    CHECK ("task" IN ('preparation', 'note', 'diagnosis', 'prescription', 'order', 'certificate')),
  CONSTRAINT "task_timing_total_arm_known"
    CHECK ("arm" IN ('ASSISTED', 'UNASSISTED', 'NONE')),
  CONSTRAINT "task_timing_total_counts"
    CHECK ("encounters" > 0
           AND ("used_encounters" IS NULL OR "used_encounters" BETWEEN 0 AND "encounters")
           AND "median_ms" >= 0 AND "p90_ms" >= "median_ms")
);

CREATE UNIQUE INDEX "task_timing_total_one_per_cell"
  ON "task_timing_total" (
    "evaluation_id",
    COALESCE("site_id", '00000000-0000-0000-0000-000000000000'::uuid),
    "task",
    "arm"
  );

-- TM-029. Nothing is measured or drawn into a closed evaluation. FOR SHARE
-- waits for a close in flight (which holds the row FOR UPDATE) and then reads
-- it closed, so no measure slips in after the detail was deleted.
CREATE OR REPLACE FUNCTION task_timing_evaluation_is_open()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
     FROM "task_timing_evaluation"
    WHERE "id" = NEW."evaluation_id" AND "closed_at" IS NULL
      FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task_timing_evaluation_is_open: evaluation % is closed', NEW."evaluation_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "task_timing_evaluation_is_open"
  BEFORE INSERT ON "task_timing"
  FOR EACH ROW EXECUTE FUNCTION task_timing_evaluation_is_open();

CREATE TRIGGER "task_timing_arm_evaluation_is_open"
  BEFORE INSERT ON "task_timing_arm"
  FOR EACH ROW EXECUTE FUNCTION task_timing_evaluation_is_open();

-- TM-006. An arm is drawn once: changing it would rewrite which arm the
-- measures of that encounter fell in.
CREATE OR REPLACE FUNCTION task_timing_arm_is_drawn_once()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'task_timing_arm_is_drawn_once: the arm of encounter % was drawn already', OLD."encounter_id"
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "task_timing_arm_is_drawn_once"
  BEFORE UPDATE ON "task_timing_arm"
  FOR EACH ROW EXECUTE FUNCTION task_timing_arm_is_drawn_once();

-- SC-107. An evaluation closes only once its detail is gone: no measure and no
-- draw of a person outlives it (D-270 §4).
CREATE OR REPLACE FUNCTION task_timing_evaluation_closes_empty()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."closed_at" IS NOT NULL AND OLD."closed_at" IS NULL
     AND (EXISTS (SELECT 1 FROM "task_timing" WHERE "evaluation_id" = NEW."id")
          OR EXISTS (SELECT 1 FROM "task_timing_arm" WHERE "evaluation_id" = NEW."id")) THEN
    RAISE EXCEPTION 'task_timing_evaluation_detail_left: evaluation % still holds detail', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "task_timing_evaluation_closes_empty"
  BEFORE UPDATE ON "task_timing_evaluation"
  FOR EACH ROW EXECUTE FUNCTION task_timing_evaluation_closes_empty();
