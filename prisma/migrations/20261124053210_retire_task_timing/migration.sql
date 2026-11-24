-- retire_task_timing
--
-- D-360 §2 (approved 23-11-2026, extended to the whole module 24-11-2026).
-- The task-time measurement (TM-001 to TM-032, REQ-188) leaves the system with
-- the thesis evaluation: the thesis is frozen in PROYECTO/ (tag
-- `tesis-final`). Its four tables and their four functions go; their triggers,
-- indexes and constraints go with the tables. Development only, without
-- production: the rows were per-person evaluation data that closing an
-- evaluation deleted anyway (TM-027), and nothing here is versioned
-- (`record_version`).
--
-- Children first: `task_timing`, `task_timing_arm` and `task_timing_total`
-- reference `task_timing_evaluation`.

DROP TABLE "task_timing";
DROP TABLE "task_timing_arm";
DROP TABLE "task_timing_total";
DROP TABLE "task_timing_evaluation";

DROP FUNCTION "task_timing_evaluation_is_open"();
DROP FUNCTION "task_timing_arm_is_drawn_once"();
DROP FUNCTION "task_timing_evaluation_closes_empty"();
DROP FUNCTION "task_timing_evaluation_design_is_fixed"();
