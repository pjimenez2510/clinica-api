-- DOC-124, DOC-125 (D-348 §3). The results of an order, composed on demand and
-- never filed: like the summary, no `document_render` row can be of this kind
-- (`document_render_kind_matches_subject` admits only the four archived ones,
-- even with a `service_order_id`).
ALTER TYPE "document_kind" ADD VALUE 'ORDER_RESULTS';
