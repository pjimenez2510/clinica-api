-- feat/mi-cuenta-firma (07-12-2026, decision of the author): the practitioner's
-- scanned signature is gone. No document ever printed it — art. 5.d.iii of
-- the Res. ACESS-2023-0030 refuses «rúbricas o trazos por firma» — and the
-- electronic signature's visible stamp is what signs now.
--
-- Only the REFERENCE goes. The images already uploaded stay in
-- `document_image`, which admits neither UPDATE nor DELETE (DOC-058); the
-- foreign key goes with the column.
ALTER TABLE practitioner DROP COLUMN signature_image_id;
