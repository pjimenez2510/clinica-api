-- B26 (D-360 §5.1). EL VISTO BUENO DE QUIEN SUPERVISA LA CAJA.
--
-- Una fila aparte que se añade y no se edita, y no columnas en `cash_session`:
-- el cierre es final (`trg_cash_session_is_final`, BI-252) y abrirlo a un
-- UPDATE para poner «revisado por» debilitaría esa garantía.
--
-- La clave primaria es el cierre: un cierre, como mucho un visto bueno
-- (BI-331).

CREATE TABLE "cash_session_review" (
  "cash_session_id" UUID NOT NULL,
  "reviewed_by_id"  UUID NOT NULL,
  -- El reloj de la aplicación (los e2e lo mueven), nunca now() de PostgreSQL.
  "reviewed_at"     TIMESTAMPTZ(6) NOT NULL,
  "note"            VARCHAR(300),

  CONSTRAINT "cash_session_review_pkey" PRIMARY KEY ("cash_session_id"),
  CONSTRAINT "cash_session_review_session_fk" FOREIGN KEY ("cash_session_id")
    REFERENCES "cash_session"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "cash_session_review_reviewer_fk" FOREIGN KEY ("reviewed_by_id")
    REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  -- Una nota de espacios no es una nota.
  CONSTRAINT "cash_session_review_note_not_blank"
    CHECK ("note" IS NULL OR btrim("note") <> '')
);

CREATE INDEX "cash_session_review_by_reviewer"
  ON "cash_session_review" ("reviewed_by_id");

-- BI-330. Nadie revisa su propio cierre, y uno con diferencia pide una nota.
-- Las dos miran el cierre, otra tabla: por eso un disparador y no un CHECK.
CREATE OR REPLACE FUNCTION trg_cash_session_review_guard()
RETURNS TRIGGER AS $$
DECLARE
  owner_id UUID;
  diff     NUMERIC(12, 2);
BEGIN
  SELECT s."user_id", s."difference" INTO owner_id, diff
    FROM "cash_session" s WHERE s."id" = NEW."cash_session_id";
  IF owner_id IS NULL THEN
    -- La clave foránea lo dirá con su propio código.
    RETURN NEW;
  END IF;
  IF NEW."reviewed_by_id" = owner_id THEN
    RAISE EXCEPTION 'cash_session_review_not_own: nobody reviews their own cash close'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'cash_session_review_not_own';
  END IF;
  IF diff <> 0 AND (NEW."note" IS NULL OR btrim(NEW."note") = '') THEN
    RAISE EXCEPTION 'cash_session_review_note_required: a close with a difference needs a note to be reviewed'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'cash_session_review_note_required';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_session_review_guard
  BEFORE INSERT ON "cash_session_review"
  FOR EACH ROW EXECUTE FUNCTION trg_cash_session_review_guard();

-- BI-331. Revisado, no cambia ni se borra.
CREATE OR REPLACE FUNCTION trg_cash_session_review_is_final()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'cash_session_review_is_final: a cash close review cannot be modified'
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_session_review_is_final
  BEFORE UPDATE OR DELETE ON "cash_session_review"
  FOR EACH ROW EXECUTE FUNCTION trg_cash_session_review_is_final();

-- TRUNCATE salta los disparadores de fila: también se niega.
CREATE TRIGGER trg_cash_session_review_no_truncate
  BEFORE TRUNCATE ON "cash_session_review"
  FOR EACH STATEMENT EXECUTE FUNCTION trg_cash_session_review_is_final();
