#!/bin/sh
set -eu
umask 077
echo "backup: waiting for 04:00 $(date +%Z) to dump into /backups"
while true; do
  file="/backups/faz3a-$(date +%F).dump"
  if [ "$(date +%H)" = "04" ] && [ ! -f "$file" ]; then
    if pg_dump --format=custom --compress=6 --file="$file.partial"; then
      mv "$file.partial" "$file"
      find /backups -name 'faz3a-*.dump' -mtime +6 -delete
      echo "backup: wrote $file ($(du -h "$file" | cut -f1))"
    else
      rm -f "$file.partial"
      echo "backup: pg_dump failed, retrying in 10 minutes" >&2
    fi
  fi
  sleep 600
done
