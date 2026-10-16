#!/bin/sh
# Restaura una copia en una base NUEVA (nunca encima de `clinica`).
#
#   ./restore.sh backups/clinica-<fecha>.dump.age ~/clave-copias.txt clinica_restaurada
#
# La clave privada de age se trae solo para esto y se borra después.
set -eu
copy=${1:?uso: restore.sh <copia.dump.age> <clave-age> <base-nueva>}
key=${2:?falta la clave privada de age}
target=${3:?falta el nombre de la base nueva}
[ "$target" = clinica ] && { echo "no se restaura encima de clinica" >&2; exit 1; }

compose="docker compose -f docker-compose.prod.yml"
$compose exec -T postgres createdb -U clinica "$target"
docker run --rm -i -v "$(cd "$(dirname "$key")" && pwd)/$(basename "$key")":/key:ro alpine:3 \
  sh -c 'apk add --no-cache age >/dev/null && age -d -i /key' < "$copy" \
  | $compose exec -T postgres pg_restore -U clinica -d "$target" --no-owner --exit-on-error
echo "restaurada en $target"
