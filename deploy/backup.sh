#!/bin/sh
# Copia diaria de la base, cifrada con age para BACKUP_AGE_RECIPIENT (la clave
# privada NO está en el servidor), con retención de BACKUP_RETENTION_DAYS.
# Corre dentro del servicio `backup` de docker-compose.prod.yml. Una copia ya:
#   docker compose -f docker-compose.prod.yml exec backup sh /backup.sh ahora
set -eu
# Sin esto el `if` solo mira a age, y un pg_dump cortado se guardaría como bueno.
set -o pipefail
command -v age >/dev/null || apk add --no-cache age >/dev/null

copy() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  out="/backups/clinica-$stamp.dump.age"
  if pg_dump --format=custom --no-owner | age -r "$BACKUP_AGE_RECIPIENT" > "$out.partial"; then
    mv "$out.partial" "$out"
    echo "copia: $out ($(du -h "$out" | cut -f1))"
  else
    rm -f "$out.partial"
    echo "copia FALLIDA $stamp" >&2
    return 1
  fi
}

if [ "${1:-}" = ahora ]; then copy; exit; fi

# Solo tras una copia buena, y nunca las 7 más recientes: si las copias
# fallan dos semanas, la retención no se lleva la última que sirve.
prune() {
  ls -1t /backups/clinica-*.dump.age 2>/dev/null | tail -n +8 | while read -r f; do
    [ -n "$(find "$f" -mtime +"$BACKUP_RETENTION_DAYS")" ] && rm -v "$f"
  done
}

while true; do
  if copy; then prune; fi
  sleep "$BACKUP_EVERY_SECONDS"
done
