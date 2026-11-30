-- AU-088, ADR-016. The aggregate of every statement the database runs —
-- calls, mean and total time, buffers — with the values replaced by
-- placeholders. Creating the extension needs no restart and does not need
-- the library loaded: on a server started without
-- `shared_preload_libraries=pg_stat_statements` (the shared development
-- container, until it is recreated) this succeeds and the view refuses to be
-- read; once PostgreSQL starts with the library, the view answers with no
-- further migration.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
