#!/bin/sh
# Restaura una copia en una base NUEVA (nunca encima de `clinica`). La clave
# privada de age NO toca el servidor: se descifra en su computadora y el
# volcado viaja por SSH. Desde su computadora:
#
#   age -d -i clave-copias.txt clinica-<fecha>.dump.age \
#     | ssh clinica@<ip> 'cd clinica/clinica-api/deploy && ./restore.sh clinica_restaurada'
#
# En la prueba local, igual sin ssh.
set -eu
target=${1:?uso: age -d -i <clave> <copia> | restore.sh <base-nueva>}
[ "$target" = clinica ] && { echo "no se restaura encima de clinica" >&2; exit 1; }
[ -t 0 ] && { echo "el volcado descifrado entra por la entrada estándar" >&2; exit 1; }

compose="docker compose -f docker-compose.prod.yml"
$compose exec -T postgres createdb -U clinica "$target"
$compose exec -T postgres pg_restore -U clinica -d "$target" --no-owner --exit-on-error
echo "restaurada en $target"
