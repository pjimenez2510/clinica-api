-- invoice_search_trigram
--
-- BI-370 (audit A8, BC-04, BT-07). Comprobantes is searched by the buyer's
-- name with `ILIKE '%…%'`, which no B-tree serves: every search read the
-- whole table. `pg_trgm` is already installed (`patient_search_name_trgm`).
--
-- NOT the access key. Measured with 50 000 invoices: a trigram index on the
-- 49 digits is SLOWER than the table walk (16 ms against 9 ms), because a key
-- is digits only and nearly every trigram of a number is in every row, so the
-- bitmap brings back the whole table to recheck.
--
-- Not `CONCURRENTLY`: the database is in its `development` phase
-- (`scripts/database-phase.mjs`) and Prisma runs a migration as one block,
-- where `CREATE INDEX CONCURRENTLY` cannot go. The policy is audit item M14.
--
-- Prisma cannot describe a GIN operator class, so these names are in
-- `PROTECTED` of `scripts/check-migrations.mts`.

CREATE INDEX "invoice_buyer_name_trgm" ON "invoice" USING gin ("buyer_name" gin_trgm_ops);
CREATE INDEX "credit_note_buyer_name_trgm" ON "credit_note" USING gin ("buyer_name" gin_trgm_ops);
