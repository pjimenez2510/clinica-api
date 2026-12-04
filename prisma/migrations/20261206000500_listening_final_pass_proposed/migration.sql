-- AS-678 (code review I4 of feat/escucha-una-pasada). Whether the proposal of
-- the last run was asked: the `heard_until_ms` of the run whose proposal was
-- asked. The run settles in one transaction and its proposal was asked after
-- the COMMIT, in memory: a process that went down between the two left the
-- run settled and nothing proposed. The retry and the start look for a run
-- settled whose mark is not its end. A later run moves `heard_until_ms`, so
-- it owes its own proposal without resetting anything.

ALTER TABLE "listening_final_pass"
  ADD COLUMN "proposed_until_ms" INTEGER,
  -- NULL is meant here (nothing asked yet): spelt out.
  ADD CONSTRAINT "listening_final_pass_proposed_within_heard"
    CHECK ("proposed_until_ms" IS NULL
           OR ("proposed_until_ms" >= 0 AND "proposed_until_ms" <= "heard_until_ms"));

-- What settled before this column was proposed then (or never will be): none
-- of it is asked again at the first start.
UPDATE "listening_final_pass" SET "proposed_until_ms" = "heard_until_ms"
WHERE "phase" = 'DONE';
