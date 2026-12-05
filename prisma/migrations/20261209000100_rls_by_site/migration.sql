-- rls_by_site
--
-- D-361 §8 (AU-098 to AU-102). Row level security on the five operational
-- tables that carry a site — `agenda_entry`, `invoice`, `payment`,
-- `cash_session`, `document_render` — for the API's role only.
--
-- The application already filters by site in ONE helper (AU-069) and proves
-- it with two sites (AU-070 to AU-073). This is the second wall: a query that
-- forgets the filter, or a raw statement written tomorrow, still returns only
-- the sites of the transaction. The design is in
-- `clinica-docs/planes/feat-rls-por-sede.md`.
--
-- WHO IS SUBJECT TO IT. `clinica_app` and its members (in production the
-- login `clinica_api`, DESPLIEGUE.md). Not the owner that runs this migration,
-- the seed and the scripts: no `FORCE ROW LEVEL SECURITY`, on purpose.
--
-- WHERE THE SITES COME FROM. `app.site_ids`, set with
-- `set_config('app.site_ids', …, true)` INSIDE each transaction by
-- `SiteScopedPool`: a comma-separated list of site ids, or `*` for every site
-- (background work and the listed exceptions, AU-100). Local to the
-- transaction, so a pooled connection never carries a request's sites to the
-- next one (AU-099). Unset — NULL or '' — the policy sees no row at all
-- (closed by default, AU-098).

-- ── The role ──────────────────────────────────────────────────────────────
-- Roles belong to the cluster, not to the database: the development cluster
-- holds several databases that each run this migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_app') THEN
    CREATE ROLE clinica_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

-- AU-102. Whatever was created with the attribute by hand loses it here: a
-- role that bypasses the policy would make this whole migration decoration.
ALTER ROLE clinica_app NOSUPERUSER NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO clinica_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinica_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO clinica_app;
-- Tables and sequences of LATER migrations, created by whoever runs them —
-- the same owner as this one.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinica_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO clinica_app;

-- ── The policy ────────────────────────────────────────────────────────────
-- The sites of the transaction, as an array: `*` is every site that exists,
-- read from `site` (a global grant covers the sites opened later too, D-023,
-- so it is resolved here and not listed by the application). Unset or empty
-- it is NULL, and `site_id = ANY (NULL)` is never true. A malformed value
-- fails the cast: loud, never «every site».
CREATE FUNCTION app_site_ids() RETURNS uuid[]
  LANGUAGE sql STABLE PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE current_setting('app.site_ids', true)
           WHEN '*' THEN (SELECT coalesce(array_agg(id), '{}') FROM site)
           ELSE string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[]
         END
$$;

-- `(SELECT app_site_ids())::uuid[]` and not the bare call (the cast keeps it a
-- scalar subquery: `ANY (subquery)` would compare with each ROW): wrapped, it is an InitPlan
-- evaluated ONCE per statement and usable as an index condition on the
-- `(site_id, …)` indexes of the five tables. Written as
-- `current_setting(...) = '*' OR site_id = ANY (...)` it was a Filter
-- evaluated row by row after reading the whole index (EXPLAIN in
-- `site-row-security.spec.ts`). `WITH CHECK` refuses writing a row into a
-- site out of scope, and moving one there.
CREATE POLICY site_isolation ON agenda_entry FOR ALL TO clinica_app
  USING (site_id = ANY ((SELECT app_site_ids())::uuid[]))
  WITH CHECK (site_id = ANY ((SELECT app_site_ids())::uuid[]));
CREATE POLICY site_isolation ON invoice FOR ALL TO clinica_app
  USING (site_id = ANY ((SELECT app_site_ids())::uuid[]))
  WITH CHECK (site_id = ANY ((SELECT app_site_ids())::uuid[]));
CREATE POLICY site_isolation ON payment FOR ALL TO clinica_app
  USING (site_id = ANY ((SELECT app_site_ids())::uuid[]))
  WITH CHECK (site_id = ANY ((SELECT app_site_ids())::uuid[]));
CREATE POLICY site_isolation ON cash_session FOR ALL TO clinica_app
  USING (site_id = ANY ((SELECT app_site_ids())::uuid[]))
  WITH CHECK (site_id = ANY ((SELECT app_site_ids())::uuid[]));
CREATE POLICY site_isolation ON document_render FOR ALL TO clinica_app
  USING (site_id = ANY ((SELECT app_site_ids())::uuid[]))
  WITH CHECK (site_id = ANY ((SELECT app_site_ids())::uuid[]));

ALTER TABLE agenda_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_render ENABLE ROW LEVEL SECURITY;

-- ── Integrity does not depend on who writes (AU-101) ───────────────────────
-- These functions READ one of the five tables to keep an invariant: the
-- payments of a closed drawer, the invoice a credit note credits, the last
-- sequential of an emission point, the appointment an attention matches...
-- Run as the caller, the policy would hide the rows of other sites from
-- them, and an invariant would hold or not depending on the sites of whoever
-- writes. As their owner, they see every row, as constraints do. Fourteen are
-- trigger functions, which cannot be called by hand; the other three are
-- helpers of triggers (`emission_point_used_sequential` is also read by the
-- numbering screen, and answers one number). `search_path` is pinned, as a
-- SECURITY DEFINER function requires.
--
-- `CREATE OR REPLACE FUNCTION` resets these attributes: a later migration that
-- redefines one of them must repeat them. `site-row-security.spec.ts` fails
-- if any function of `public` reads one of the five tables without them.
ALTER FUNCTION agenda_triage_assignment_after_insert() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION agenda_triage_assignment_before_insert() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION clear_pending_attendance_confirmations(uuid, uuid) SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION credit_note_credits_an_authorised_invoice() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION credit_note_within_its_invoice() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION document_render_supersession_is_coherent() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION emission_point_code_fixed_once_used() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION emission_point_used_sequential(uuid, character) SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION encounter_completes_when_settled(uuid) SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION encounter_matches_appointment() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION trg_cash_session_guard() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION trg_cash_session_matches_its_payments() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION trg_cash_session_review_guard() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION trg_payment_guard() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION trg_payment_only_reverses() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION voucher_renumbering_is_due() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION waitlist_entry_conversion_is_consented() SECURITY DEFINER SET search_path = public, pg_temp;

-- ── The three helpers: not for anyone to call ──────────────────────────────
-- Unlike a trigger function, a helper CAN be called by hand, and as its owner
-- it reads past the policy. `clear_pending_attendance_confirmations` with a
-- NULL site clears marks at every site and writes the audit trail;
-- `encounter_completes_when_settled` closes an attention. Nobody but their
-- triggers calls them: those triggers run as the owner too, and EXECUTE is
-- taken from everybody else (PostgreSQL grants it to PUBLIC by default).
-- `emission_point_used_sequential` answers one number of one emission point,
-- and the numbering screen and `next_voucher_sequential` read it: the API's
-- role keeps it, nobody else.
ALTER FUNCTION practitioner_schedulable_clears_attendance_confirmation() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION practitioner_site_clears_attendance_confirmation() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION patient_account_closes_its_encounter() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION service_order_draft_resolved_closes_encounter() SECURITY DEFINER SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION clear_pending_attendance_confirmations(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION encounter_completes_when_settled(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION emission_point_used_sequential(uuid, character) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION emission_point_used_sequential(uuid, character) TO clinica_app;

-- ── A practitioner's leave, at any site (AG-129, AG-192, AG-218) ───────────
-- Who is on duty here and now: nobody under a live block, WHEREVER the block
-- was recorded — a week of leave is the person's, not one site's (AG-038,
-- AG-152). It is read inside the emergency alert's transaction, scoped to
-- the request, where the API cannot widen one statement: the database
-- answers it, as their owner, and only a yes or no leaves.
CREATE FUNCTION practitioner_blocked_at(p_practitioner uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM agenda_entry b
     WHERE b.practitioner_id = p_practitioner
       AND b.kind = 'BLOCK'
       AND b.released_at IS NULL
       AND b.starts_at <= p_at
       AND b.ends_at > p_at
  )
$$;
REVOKE EXECUTE ON FUNCTION practitioner_blocked_at(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION practitioner_blocked_at(uuid, timestamptz) TO clinica_app;

-- The migrations' ledger is the owner's business.
REVOKE ALL ON TABLE _prisma_migrations FROM clinica_app;
