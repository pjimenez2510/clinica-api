-- retire_evaluation_kit
--
-- D-360 §1 (22-11-2026). The kit of the evaluation with doctors (TM-033 to
-- TM-048) leaves the system: the thesis is frozen in PROYECTO/ (tag
-- `tesis-final`). Its five tables and their two functions go; their triggers
-- go with the tables. Development only, without production: the rows were
-- per-person evaluation data that the close of an evaluation deleted anyway
-- (TM-048) and nothing is versioned (`record_version`).
--
-- What STAYS: `task_timing_evaluation.design` and its trigger (TM-031, TM-032
-- belong to the evaluation cycle of «Tiempo por tarea», D-360 §2 pending) and
-- `evaluation_database` (EN-316).

DROP TABLE "evaluation_review";
DROP TABLE "evaluation_case";
DROP TABLE "evaluation_typing_test";
DROP TABLE "evaluation_questionnaire";
DROP TABLE "evaluation_script";

DROP FUNCTION "evaluation_review_not_own_case"();
DROP FUNCTION "evaluation_kit_evaluation_is_open"();
