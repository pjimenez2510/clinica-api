-- cash_desk_list_indexes
--
-- BI-314 to BI-322 (D-360 §1). The cash desk's lists page, count and order in
-- the database, by site and by the instant a row reached caja, newest first
-- with the id as tie-breaker (BI-316, BI-320).

-- BI-314, BI-316. The accounts of a site by their opening.
CREATE INDEX "patient_account_by_site" ON "patient_account" ("site_id", "opened_at" DESC, "id" DESC);

-- BI-320. The invoices of a site by their issuance (credit notes already have
-- `credit_note_by_site`).
CREATE INDEX "invoice_by_site" ON "invoice" ("site_id", "issued_at" DESC, "id" DESC);
