-- test_mark_trail
--
-- Written by hand. `prisma migrate dev` is forbidden in this repository: it
-- proposes dropping the generated columns, the GIN and BRIN indexes, the
-- partial unique indexes and the triggers, because schema.prisma cannot
-- describe them. See scripts/new-migration.mts.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- EN-305, EN-315, EN-316 (D-310 §4–§6). Who marks a correction as a test,
-- where, and how a wrong mark is undone
-- ═══════════════════════════════════════════════════════════════════════════
--
-- §5. A mark sets aside a correction —the weight a dose is calculated with—
-- from every figure. In a real clinic, anyone with access to the base could
-- set a real one aside. `evaluation_database` is one row that DECLARES this
-- base an evaluation base, with its name, who declared it from which
-- operating-system account and when; insert-only. A mark or an annulment is
-- refused unless the row exists and names THIS database: a backup restored
-- under another name does not carry the licence.
--
-- Not the `COMMENT ON DATABASE 'clinica:base-de-evaluacion'` that
-- `pnpm db:evaluacion` writes: that comment is the licence to WIPE the base
-- (scripts/evaluation/wipe-guard.mts), and the author's own base, which holds
-- the evaluation, must be able to take marks without becoming wipeable.
--
-- §4. The mark is made by an account with the ADMIN role (an active grant to
-- an active role, on an active account), and keeps the operating-system user
-- that ran the order. Existing marks predate the column: NULL, and the CHECK
-- applies to new rows only (`NOT VALID`).
--
-- The `access_audit` row of a mark or an annulment is written by the base
-- (`trg_record_version_test_mark_trail`), so an INSERT typed by hand leaves
-- it too.
--
-- §6. A wrong mark is annulled, never deleted: one annulment per mark, with
-- who, when, why and from which operating-system user; insert-only, ADMIN
-- only and evaluation base only, like the mark.
--
-- NO DATA TO TOUCH.
-- Afterwards: pnpm migrations:check && pnpm db:deploy

CREATE TABLE "evaluation_database" (
  "singleton" BOOLEAN NOT NULL DEFAULT true,
  "database_name" TEXT NOT NULL,
  "declared_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "declared_from_os_user" VARCHAR(64) NOT NULL,

  CONSTRAINT "evaluation_database_pkey" PRIMARY KEY ("singleton"),
  CONSTRAINT "evaluation_database_single_row" CHECK ("singleton"),
  CONSTRAINT "evaluation_database_os_user_present" CHECK ("declared_from_os_user" ~ '\S')
);

CREATE OR REPLACE FUNCTION evaluation_database_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'evaluation_database is insert-only'
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'La declaración de base de evaluación no se modifica ni se borra.';
END;
$$;

CREATE TRIGGER trg_evaluation_database_insert_only
  BEFORE UPDATE OR DELETE ON "evaluation_database"
  FOR EACH ROW
  EXECUTE FUNCTION evaluation_database_insert_only();

CREATE TRIGGER trg_evaluation_database_no_truncate
  BEFORE TRUNCATE ON "evaluation_database"
  FOR EACH STATEMENT
  EXECUTE FUNCTION evaluation_database_insert_only();

ALTER TABLE "record_version_test_mark"
  ADD COLUMN "marked_from_os_user" VARCHAR(64);

-- IS NOT NULL spelled out: `NULL ~ '\S'` is NULL, and a CHECK that yields
-- NULL passes (clean-context review M1).
ALTER TABLE "record_version_test_mark"
  ADD CONSTRAINT "record_version_test_mark_os_user_present"
  CHECK ("marked_from_os_user" IS NOT NULL AND "marked_from_os_user" ~ '\S') NOT VALID;

CREATE TABLE "record_version_test_mark_annulment" (
  "record_version_id" UUID NOT NULL,
  "annulled_by" UUID NOT NULL,
  "annulled_at" TIMESTAMPTZ(6) NOT NULL,
  "reason" VARCHAR(300) NOT NULL,
  "annulled_from_os_user" VARCHAR(64) NOT NULL,

  CONSTRAINT "record_version_test_mark_annulment_pkey" PRIMARY KEY ("record_version_id"),
  CONSTRAINT "record_version_test_mark_annulment_mark_fkey" FOREIGN KEY ("record_version_id")
    REFERENCES "record_version_test_mark"("record_version_id") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "record_version_test_mark_annulment_annulled_by_fkey" FOREIGN KEY ("annulled_by")
    REFERENCES "app_user"("id") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT "record_version_test_mark_annulment_reason_present" CHECK ("reason" ~ '\S'),
  CONSTRAINT "record_version_test_mark_annulment_os_user_present" CHECK ("annulled_from_os_user" ~ '\S')
);

CREATE OR REPLACE FUNCTION record_version_test_mark_annulment_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'record_version_test_mark_annulment is insert-only'
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'La anulación de una marca de prueba no se modifica ni se borra.';
END;
$$;

CREATE TRIGGER trg_record_version_test_mark_annulment_insert_only
  BEFORE UPDATE OR DELETE ON "record_version_test_mark_annulment"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_annulment_insert_only();

CREATE TRIGGER trg_record_version_test_mark_annulment_no_truncate
  BEFORE TRUNCATE ON "record_version_test_mark_annulment"
  FOR EACH STATEMENT
  EXECUTE FUNCTION record_version_test_mark_annulment_insert_only();

-- EN-305, EN-316. Shared by the mark and its annulment: the user who writes
-- it is the column named by TG_ARGV[0].
CREATE OR REPLACE FUNCTION record_version_test_mark_licensed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_user UUID := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "evaluation_database"
     WHERE "database_name" = current_database()
  ) THEN
    RAISE EXCEPTION 'test marks are only written on a declared evaluation database'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'record_version_test_mark_evaluation_only',
            HINT = 'Solo una base declarada de evaluación (pnpm evaluacion:declarar-base) admite marcas de corrección de prueba.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM "user_role_grant" g
      JOIN "role" r ON r."id" = g."role_id"
      JOIN "app_user" u ON u."id" = g."user_id"
     WHERE g."user_id" = v_user
       AND g."revoked_at" IS NULL
       AND r."code" = 'ADMIN'
       AND r."active"
       AND u."active"
  ) THEN
    RAISE EXCEPTION 'test marks are written by an administrator'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'record_version_test_mark_by_admin',
            HINT = 'Solo una cuenta activa con el rol de administración marca o anula una corrección de prueba.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_record_version_test_mark_licensed
  BEFORE INSERT ON "record_version_test_mark"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_licensed('marked_by');

CREATE TRIGGER trg_record_version_test_mark_annulment_licensed
  BEFORE INSERT ON "record_version_test_mark_annulment"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_licensed('annulled_by');

-- EN-305, EN-315. The trail is written by the base, in the same statement as
-- the mark or its annulment: an INSERT typed by hand leaves it too (review
-- M1). The account that answers for it, and in `user_agent` the
-- operating-system user that ran it.
CREATE OR REPLACE FUNCTION record_version_test_mark_trail()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_row JSONB := to_jsonb(NEW);
BEGIN
  INSERT INTO "access_audit" ("user_id", "resource_type", "resource_id", "action", "user_agent")
  VALUES (
    (v_row ->> TG_ARGV[0])::uuid,
    'record_version',
    NEW."record_version_id"::text,
    TG_ARGV[1],
    'pnpm evaluacion:marcar-prueba · usuario del sistema ' || (v_row ->> TG_ARGV[2])
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_record_version_test_mark_trail
  AFTER INSERT ON "record_version_test_mark"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_trail('marked_by', 'TEST_MARK', 'marked_from_os_user');

CREATE TRIGGER trg_record_version_test_mark_annulment_trail
  AFTER INSERT ON "record_version_test_mark_annulment"
  FOR EACH ROW
  EXECUTE FUNCTION record_version_test_mark_trail('annulled_by', 'TEST_MARK_ANNULLED', 'annulled_from_os_user');
