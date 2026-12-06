-- access_audit_partitioned
--
-- Audit M13 (BT-11). `access_audit` is written on almost every clinical read
-- — some 1 200 rows a day from the waiting-room board alone (D-176 §5) — and
-- is never purged. This migration splits it by month so a cold month can one
-- day be detached and archived WITHOUT rewriting the table or deleting a row.
-- Nothing is detached or archived here: how long the trail is kept, and what
-- is done with a cold month, is a legal decision (D-445). The design is in
-- `clinica-docs/planes/fix-access-audit-particionada.md`.
--
-- WRITTEN FOR THE `development` PHASE (`scripts/database-phase.mjs`): the old
-- table is copied in one `INSERT … SELECT` and dropped. In `production` the
-- copy would be done in batches outside the migration (audit M14).
--
-- WHAT STAYS THE SAME, AND MUST:
--   - every column, default, `CHECK`, and the comments of the columns and of
--     the two payload `CHECK`s;
--   - `trg_access_audit_immutable` (UPDATE, DELETE) and
--     `trg_access_audit_no_truncate` (TRUNCATE), on the parent AND on every
--     partition (see «The seal» below);
--   - the two btrees and the BRIN `access_audit_occurred_brin`, by name;
--   - the sequence `access_audit_id_seq`, so ids carry on where they were.
--
-- WHAT CHANGES:
--   - the primary key is `(id, occurred_at)`: PostgreSQL requires every unique
--     constraint of a partitioned table to include the partition key. So the
--     key alone no longer stops two rows sharing an `id`; what does is that
--     an `id` can ONLY come from the sequence (`access_audit_assign_id`, below):
--     a row cannot be forged with the number of a real one.
--   - the API's role (`clinica_app`) writes and reads through the parent only;
--     it holds no privilege on a partition, and it cannot detach or drop one
--     (only the owner can).

-- ── The old table steps aside ─────────────────────────────────────────────
-- Its index and key names are taken back by the new parent below.
ALTER TABLE access_audit RENAME TO access_audit_unpartitioned;
ALTER INDEX access_audit_pkey RENAME TO access_audit_unpartitioned_pkey;
ALTER INDEX access_audit_occurred_brin RENAME TO access_audit_unpartitioned_occurred_brin;
ALTER INDEX access_audit_resource_type_resource_id_occurred_at_idx
  RENAME TO access_audit_unpartitioned_resource_idx;
ALTER INDEX access_audit_user_id_occurred_at_idx
  RENAME TO access_audit_unpartitioned_user_idx;
-- Owned by the old column, `DROP TABLE` would take the sequence with it.
ALTER SEQUENCE access_audit_id_seq OWNED BY NONE;

-- ── The parent ─────────────────────────────────────────────────────────────
CREATE TABLE access_audit (
  -- No default: `access_audit_assign_id` gives every row its number.
  id               bigint NOT NULL,
  occurred_at      timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id          uuid,
  resource_type    varchar(64) NOT NULL,
  resource_id      varchar(64) NOT NULL,
  action           varchar(32) NOT NULL,
  ip               inet,
  user_agent       varchar(512),
  trace_id         varchar(32),
  emergency_reason text,
  before           jsonb,
  after            jsonb,
  context_type     varchar(64),
  context_id       varchar(64),
  CONSTRAINT access_audit_pkey PRIMARY KEY (id, occurred_at),
  -- The four CHECKs as they stand after `20261124044742_receivables_export_trail`.
  -- Read the headers of `20260814161031_access_audit_previous_value` and
  -- `20260930140057_access_audit_context` before widening any of them.
  CONSTRAINT access_audit_context_both_or_neither
    CHECK ((context_type IS NULL) = (context_id IS NULL)),
  CONSTRAINT access_audit_context_declared_types
    CHECK (context_type IS NULL
           OR context_type IN ('agenda_entry', 'app_user', 'user_role_grant', 'role')),
  CONSTRAINT access_audit_payload_only_for_declared_resources
    CHECK ((before IS NULL AND after IS NULL)
           OR resource_type IN (
             'configuration', 'staff', 'organization', 'auth',
             'billable_service', 'billable_service_category', 'price', 'payer',
             'exam_definition', 'analyte_definition', 'payment_method',
             'role_discount_limit', 'service', 'service_exam',
             'receivables_report')),
  CONSTRAINT access_audit_receivables_export_payload
    CHECK (resource_type <> 'receivables_report'
           OR (before IS NULL
               AND (after IS NULL
                    OR (jsonb_typeof(after) = 'object'
                        AND (after - ARRAY['siteId', 'sites', 'payerKind', 'rows']) = '{}'::jsonb))))
) PARTITION BY RANGE (occurred_at);

ALTER SEQUENCE access_audit_id_seq OWNED BY access_audit.id;

-- Declared on the parent: PostgreSQL builds them on every partition, the ones
-- created later included. The BRIN stays (it is protected by
-- `migrations:check` and CI): within a month it narrows a range of days for
-- almost nothing.
CREATE INDEX access_audit_occurred_brin ON access_audit
  USING brin (occurred_at) WITH (pages_per_range = 64);
CREATE INDEX access_audit_resource_type_resource_id_occurred_at_idx
  ON access_audit (resource_type, resource_id, occurred_at DESC);
CREATE INDEX access_audit_user_id_occurred_at_idx
  ON access_audit (user_id, occurred_at DESC);

COMMENT ON TABLE access_audit IS
  'Append-only log of access to personal and health data (LOPDP). '
  'Protected by trigger against UPDATE, DELETE and TRUNCATE. '
  'Partitioned by month in America/Guayaquil (audit M13); a partition is '
  'never detached until the retention decision exists (D-445).';
COMMENT ON COLUMN access_audit.before IS
  'Estado del recurso ANTES de la mutación (AG-097, CF-066). Nulo en las lecturas y en todo tipo de recurso que no figure en access_audit_payload_only_for_declared_resources.';
COMMENT ON COLUMN access_audit.after IS
  'Estado del recurso DESPUÉS de la mutación (AG-097, CF-066). Nulo cuando el recurso desapareció, y en todo tipo de recurso no declarado.';
COMMENT ON COLUMN access_audit.context_type IS
  'AG-073. Desde qué tipo de recurso se llegó al acceso (hoy, agenda_entry). Nulo cuando el acceso no se hizo desde otro recurso.';
COMMENT ON COLUMN access_audit.context_id IS
  'AG-073. Identificador del recurso desde el que se llegó. Va con context_type o no va.';
-- Verbatim from `20261124044742_receivables_export_trail`.
COMMENT ON CONSTRAINT access_audit_payload_only_for_declared_resources
  ON access_audit IS
  'D-017, D-150 (AD-10), D-362 §1. Lista blanca de tipos de recurso que pueden '
  'llevar valor anterior y posterior: configuración, administración y la '
  'descarga de saldos (receivables_report). Ningún recurso de paciente: esta '
  'tabla vigila quién mira la historia, es de solo inserción y no se purga.';
COMMENT ON CONSTRAINT access_audit_receivables_export_payload
  ON access_audit IS
  'BI-355 (D-362 §1). La fila de una descarga del CSV de saldos sólo dice sus '
  'filtros y cuántas filas salieron: ningún deudor.';

-- A row-level BEFORE trigger on a partitioned table is cloned onto every
-- partition, present and future (PostgreSQL 13+): an UPDATE or DELETE aimed
-- straight at a partition is refused as well.
CREATE TRIGGER trg_access_audit_immutable
  BEFORE UPDATE OR DELETE ON access_audit
  FOR EACH ROW
  EXECUTE FUNCTION access_audit_insert_only();

-- A statement trigger is NOT cloned, and `TRUNCATE access_audit_y2026m12`
-- does not fire the parent's: every partition gets its own (the seal).
CREATE TRIGGER trg_access_audit_no_truncate
  BEFORE TRUNCATE ON access_audit
  FOR EACH STATEMENT
  EXECUTE FUNCTION access_audit_insert_only();

-- ── The seal of a partition ────────────────────────────────────────────────
-- Its own TRUNCATE trigger, and no privilege of its own for the API's role.
-- `rls_by_site` gives `clinica_app` SELECT, INSERT, UPDATE and DELETE on every
-- table created later by default; on a partition that is a door around the
-- parent, so it is taken back. The API reaches the rows through the parent,
-- which checks the parent's privileges only.
--
-- What remains open, and only to the owner: `DETACH PARTITION` and
-- `DROP TABLE` of a partition skip every trigger. That is the archive's path
-- once D-445 is decided; the API's role cannot take it.
CREATE FUNCTION access_audit_seal_partition(p_partition regclass)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  EXECUTE format(
    'CREATE TRIGGER trg_access_audit_no_truncate BEFORE TRUNCATE ON %s '
    'FOR EACH STATEMENT EXECUTE FUNCTION access_audit_insert_only()',
    p_partition);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', p_partition);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_app') THEN
    EXECUTE format('REVOKE ALL ON %s FROM clinica_app', p_partition);
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION access_audit_seal_partition(regclass) FROM PUBLIC;

-- ── The net ────────────────────────────────────────────────────────────────
-- A row whose month has no partition lands here instead of failing: losing a
-- row of the trail is worse than a row in the wrong place. The API warns when
-- it holds rows (`AccessAuditPartitions`).
CREATE TABLE access_audit_default PARTITION OF access_audit DEFAULT;
SELECT access_audit_seal_partition('access_audit_default');

-- ── The months, created ahead ─────────────────────────────────────────────
-- `p_at` is the API's clock, never `now()`: what month «now» is belongs to
-- the application (the walkthroughs move its clock). Months are cut in
-- America/Guayaquil, so «December» is one partition in the clinic's hours.
--
-- A MONTH WHOSE ROWS ALREADY SIT IN THE DEFAULT IS SKIPPED, not created:
-- `CREATE … PARTITION OF` would fail on them, and moving them needs a DELETE
-- the trigger refuses. They stay where they are and the month keeps landing
-- in the default — misplaced, never lost. The caller is told.
--
-- `lock_timeout`: creating a partition takes an ACCESS EXCLUSIVE lock on the
-- parent for an instant, and every insert of the trail — inside a clinical
-- request's transaction, whose own budget is `DB_LOCK_TIMEOUT_MS` — queues
-- behind a waiting lock. Half a second at most, once a month; if it cannot
-- get it, the next run (a day later, three months ahead) tries again.
CREATE FUNCTION access_audit_ensure_partitions(p_at timestamptz, p_months_ahead integer)
RETURNS TABLE (created integer, default_has_rows boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET "TimeZone" = 'UTC'
SET datestyle = 'ISO, YMD'
SET lock_timeout = '500ms'
AS $$
DECLARE
  v_month   timestamp;
  v_from    timestamptz;
  v_to      timestamptz;
  v_name    text;
  v_created integer := 0;
BEGIN
  IF p_at IS NULL OR p_months_ahead IS NULL OR p_months_ahead NOT BETWEEN 0 AND 24 THEN
    RAISE EXCEPTION 'access_audit_ensure_partitions: an instant and 0 to 24 months ahead'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Two instances starting together would race on the same CREATE.
  PERFORM pg_advisory_xact_lock(hashtext('access_audit_ensure_partitions'));

  FOR i IN 0..p_months_ahead LOOP
    v_month := date_trunc('month', p_at AT TIME ZONE 'America/Guayaquil')
               + make_interval(months => i);
    v_from := v_month AT TIME ZONE 'America/Guayaquil';
    v_to := (v_month + interval '1 month') AT TIME ZONE 'America/Guayaquil';
    v_name := 'access_audit_y' || to_char(v_month, 'YYYY') || 'm' || to_char(v_month, 'MM');

    CONTINUE WHEN to_regclass('public.' || v_name) IS NOT NULL;
    IF EXISTS (SELECT 1 FROM access_audit_default
                WHERE occurred_at >= v_from AND occurred_at < v_to) THEN
      RAISE WARNING 'access_audit: % not created, its rows are in access_audit_default', v_name;
      CONTINUE;
    END IF;

    EXECUTE format(
      'CREATE TABLE %I PARTITION OF access_audit FOR VALUES FROM (%L) TO (%L)',
      v_name, v_from, v_to);
    PERFORM access_audit_seal_partition(v_name::regclass);
    v_created := v_created + 1;
  END LOOP;

  RETURN QUERY SELECT v_created, EXISTS (SELECT 1 FROM access_audit_default);
END;
$$;
REVOKE EXECUTE ON FUNCTION access_audit_ensure_partitions(timestamptz, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_app') THEN
    GRANT EXECUTE ON FUNCTION access_audit_ensure_partitions(timestamptz, integer) TO clinica_app;
  END IF;
END
$$;

-- Every month that already has rows, so the copy puts none in the default.
SELECT access_audit_ensure_partitions(month_start, 0)
  FROM (SELECT DISTINCT date_trunc('month', occurred_at AT TIME ZONE 'America/Guayaquil')
                          AT TIME ZONE 'America/Guayaquil' AS month_start
          FROM access_audit_unpartitioned) AS months;

-- Provisioning only: the database's clock picks which EMPTY partitions to
-- create before the API first runs. It places no row — a row goes where its
-- own `occurred_at`, stamped by the application, says — and creating one
-- partition too many misplaces nothing. From here on the API calls this with
-- its own clock, at start-up and daily.
SELECT access_audit_ensure_partitions(now(), 3);

-- ── The copy ───────────────────────────────────────────────────────────────
INSERT INTO access_audit (
  id, occurred_at, user_id, resource_type, resource_id, action, ip, user_agent,
  trace_id, emergency_reason, before, after, context_type, context_id)
SELECT
  id, occurred_at, user_id, resource_type, resource_id, action, ip, user_agent,
  trace_id, emergency_reason, before, after, context_type, context_id
FROM access_audit_unpartitioned;

-- The old table leaves only if every row arrived, whole: the same digest of
-- every column, in id order, on both sides — not only the same count.
DO $$
DECLARE
  v_old text;
  v_new text;
BEGIN
  SELECT md5(coalesce(string_agg(row(id, occurred_at, user_id, resource_type,
           resource_id, action, ip, user_agent, trace_id, emergency_reason,
           before, after, context_type, context_id)::text, '|' ORDER BY id), ''))
    INTO v_old FROM access_audit_unpartitioned;
  SELECT md5(coalesce(string_agg(row(id, occurred_at, user_id, resource_type,
           resource_id, action, ip, user_agent, trace_id, emergency_reason,
           before, after, context_type, context_id)::text, '|' ORDER BY id), ''))
    INTO v_new FROM access_audit;
  IF v_old <> v_new THEN
    RAISE EXCEPTION 'access_audit copy: the new table does not hold the same rows';
  END IF;
  -- The next number is past every copied one.
  IF (SELECT max(id) FROM access_audit) >
     (SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END
        FROM access_audit_id_seq) THEN
    RAISE EXCEPTION 'access_audit copy: the sequence is behind the copied ids';
  END IF;
END
$$;

DROP TABLE access_audit_unpartitioned;

-- PostgreSQL 18 names NOT NULL constraints, and the old table held the plain
-- names when the new one was created: the new ones got a `1`. Back to plain.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'access_audit'::regclass AND contype = 'n'
              AND conname LIKE '%\_not\_null1'
  LOOP
    EXECUTE format('ALTER TABLE access_audit RENAME CONSTRAINT %I TO %I',
                   r.conname, left(r.conname, -1));
  END LOOP;
END
$$;

-- ── Every id from the sequence ─────────────────────────────────────────────
-- Created AFTER the copy, which had to keep the old numbers. From here on an
-- insert that brings its own `id` is refused: «row 1234» names one row before
-- an auditor, as it did when `id` alone was the key. Cloned onto every
-- partition, like the immutability trigger.
CREATE FUNCTION access_audit_assign_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS NOT NULL THEN
    RAISE EXCEPTION 'access_audit ids come from its sequence: an insert cannot choose one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW.id := nextval('access_audit_id_seq');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_access_audit_assign_id
  BEFORE INSERT ON access_audit
  FOR EACH ROW
  EXECUTE FUNCTION access_audit_assign_id();
