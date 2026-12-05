-- perf_indexes_audit_m13_m15
--
-- Indexes from the architecture audit (M13, M15; BT-10, BT-11, BB-09), each
-- measured before and after on `clinica_dev_medias` (300 000 attentions,
-- 40 000 issued orders, 200 000 results, 40 000 renders): the plans are in
-- `clinica-docs/planes/fix-medias-backend.md`.
--
-- Not `CONCURRENTLY`: the database is in its `development` phase
-- (`scripts/database-phase.mjs`). From `production` on, `check-migrations`
-- refuses an index on a large table built without it (audit M14).

-- M13 (BT-11). `access_audit` is written on almost every clinical read and
-- read by no route. Its btree on `occurred_at` repeats the BRIN
-- `access_audit_occurred_brin`, which is what a range of time needs, and costs
-- one more index to maintain on every row. The other two btrees stay: they
-- answer «who touched this resource» and «what did this user touch».
DROP INDEX IF EXISTS "access_audit_occurred_at_idx";

-- M15 (BB-09). The critical values worklist (ORD-060) reads the results
-- flagged CRITICAL_LOW or CRITICAL_HIGH, oldest first and never cut. With no
-- index on the flag it walked every result ever recorded: 61 ms over
-- 200 000 results, growing with the history. Led by the flag, then in the
-- worklist's own order.
--
-- ⚠️ NOT PARTIAL, AND IT WAS TRIED. `WHERE abnormal_flag IN ('CRITICAL_LOW',
-- 'CRITICAL_HIGH')` is the obvious index and the planner never uses it:
-- Prisma sends the flag as `CAST($1::text AS abnormal_flag)`, a text-to-enum
-- cast is not immutable, so PostgreSQL cannot prove the query implies the
-- index's predicate. As an index condition the same cast is fine.
CREATE INDEX "observation_result_by_flag_and_time"
    ON "observation_result" ("abnormal_flag", "observed_at", "id");

-- M15 (BB-09). The archive of an order or a certificate (`listRendersOfSubject`)
-- lists every render, reissues included. The only indexes on those columns
-- are the partial uniques `WHERE supersedes_id IS NULL`, which a query that
-- includes the reissues cannot use: it walked every render. Full indexes,
-- like the ones the prescription, the invoice and the credit note already
-- have.
CREATE INDEX "document_render_by_service_order" ON "document_render" ("service_order_id");
CREATE INDEX "document_render_by_certificate" ON "document_render" ("certificate_id");

-- M15 (BT-10). Foreign keys a screen deletes through: removing a service
-- (`PrismaBillingCatalogueRepository.deleteService`) deletes its prices and
-- then the service, and each `ON DELETE RESTRICT` check walked the whole
-- child table. `price` has the GiST `price_temporal_unique`, but led by the
-- price list. The rest of BT-10's list is in no `where` and no delete path
-- today; it is left without an index on purpose (see the plan).
CREATE INDEX "charge_item_by_service" ON "charge_item" ("service_id");
CREATE INDEX "price_by_service" ON "price" ("service_id");
