#!/bin/sh
# D-361 §8 (AU-102). La cuenta con la que entra la API: `clinica_api`, miembro
# de `clinica_app`, sin BYPASSRLS ni ser dueña de nada. La seguridad por filas
# de las cinco tablas por sede (migración 20261209000100_rls_by_site) aplica a
# `clinica_app` y a sus miembros; el dueño (`clinica`) migra y siembra.
#
# PostgreSQL ejecuta este archivo UNA vez, al crear el volumen vacío. Para una
# instalación ya existente: DESPLIEGUE.md §6, «La cuenta de la API».
set -eu

: "${POSTGRES_API_PASSWORD:?falta POSTGRES_API_PASSWORD}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v api_password="$POSTGRES_API_PASSWORD" <<'SQL'
-- La migración lo crea igual si falta: aquí hace falta antes, para la membresía.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_app') THEN
    CREATE ROLE clinica_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
CREATE ROLE clinica_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
  IN ROLE clinica_app PASSWORD :'api_password';
-- D-436: muchas consultas cortas; el JIT gastaba ~290 ms compilando la lista
-- «con saldo» (390 ms con él, 89 ms sin él). En la cuenta que entra, no en la
-- base: un ajuste de rol se aplica a quien inicia sesión, no a sus grupos.
ALTER ROLE clinica_api SET jit = off;
-- pg-boss corre dentro de la API, con su cuenta, y crea sus tablas aquí.
CREATE SCHEMA pgboss AUTHORIZATION clinica_api;
SQL
