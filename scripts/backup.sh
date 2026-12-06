#!/bin/sh
# Backups of the database and the place pictures for the backup service in docker-compose.yml.
# Runs in the postgres image, so pg_dump and psql match the server. The database connection comes
# from the PG* variables; the pictures are in PICTURES_DIR (in the container, default /pictures).
#   sh /backup.sh                 back up now, then once a day, each time deleting the backups
#                                 older than BACKUP_KEEP_DAYS (the service's own command)
#   sh /backup.sh now             back up once; deletes nothing, so it is safe right before a restore
#   sh /backup.sh restore <file>  load a dump from the backup folder into an empty database, and
#                                 put its pictures back
#   sh /backup.sh prune           delete backups older than BACKUP_KEEP_DAYS
#
# A backup is a pair with one name: holiday-planner-<time>.sql.gz, the dump, gzipped plain SQL
# (readable with zcat, loaded by psql in one transaction, so a failed restore leaves nothing
# behind), and holiday-planner-<time>.pictures.tar.gz, the pictures. The dump appears last, only
# when both were written; the pictures go when their dump goes. After each backup written, by
# `daily` or `now`, the script calls BACKUP_HEARTBEAT_URL (a healthchecks.io check) when it is set.
set -eu
# A dump holds password hashes: only the owner may read it.
umask 077

dir="${BACKUP_DIR:-/backups}"
pictures="${PICTURES_DIR:-/pictures}"
keep_days="${BACKUP_KEEP_DAYS:-7}"
heartbeat_url="${BACKUP_HEARTBEAT_URL:-}"

check_keep_days() {
  case "$keep_days" in
    '' | *[!0-9]* | 0*) echo "backup: BACKUP_KEEP_DAYS must be a whole number of at least 1, not '$keep_days'" >&2; exit 1 ;;
  esac
}

# The value is not printed: the address is the check's secret.
check_heartbeat_url() {
  case "$heartbeat_url" in
    '' | https://?*) ;;
    *) echo "backup: BACKUP_HEARTBEAT_URL must be an https address, or empty" >&2; exit 1 ;;
  esac
}

# Tells the check that a backup was written. A failed call is logged and never fails the backup.
heartbeat() {
  [ -n "$heartbeat_url" ] || return 0
  # BusyBox wget (https through the image's ssl_client), 10 seconds in all. Its messages stay out
  # of the log: not all of them are known to leave the address out.
  timeout 10 wget -q -O /dev/null "$heartbeat_url" 2>/dev/null && return 0
  echo "backup: could not report the backup to BACKUP_HEARTBEAT_URL (wget ended with $?; 143 is no answer within 10 seconds)" >&2
}

wait_for_db() {
  # A fresh volume's database first initialises without listening on TCP.
  tries=0
  until pg_isready -q; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then
      echo "backup: the database at $PGHOST did not answer within 60 seconds" >&2
      return 1
    fi
    sleep 1
  done
}

prune() {
  check_keep_days
  # Only our own dump files: never anything else that happens to be in the folder.
  find "$dir" -maxdepth 1 -type f -name 'holiday-planner-*.sql.gz' -mmin +$((keep_days * 24 * 60)) -print -delete
  # A pictures archive goes with its dump, whatever its own age.
  for archive in "$dir"/holiday-planner-*.pictures.tar.gz; do
    [ -f "$archive" ] && [ ! -e "${archive%.pictures.tar.gz}.sql.gz" ] && rm -f "$archive" && echo "$archive"
  done
  return 0
}

# The picture files, by the names the API gives them: the extensions of PICTURE_TYPES in
# api/src/pictures.ts. Change both together.
picture_files() {
  from="$1"
  shift
  find "$from" -maxdepth 1 -type f \( -name '*.jpg' -o -name '*.png' -o -name '*.webp' \) ! -name '.*' "$@"
}

archive_pictures() {
  [ -d "$pictures" ] || { echo "backup: no picture folder $pictures" >&2; return 1; }
  # Not the files the API is still writing (.<name>.partial), nor a restore's.
  tar -czf "$1" --exclude='.*.partial' -C "$pictures" .
}

dump() {
  wait_for_db || return 1
  # The service once ran as root: on a Linux host an older folder may still be root's.
  [ -w "$dir" ] || { echo "backup: may not write $dir as uid $(id -u): see the README" >&2; return 1; }
  chmod 700 "$dir" || true
  stamp="holiday-planner-$(date -u +%Y-%m-%dT%H%M%SZ)"
  name="$stamp.sql.gz"
  archive="$stamp.pictures.tar.gz"
  # Written under names that do not look like a backup; renamed only when both succeeded, the
  # dump last. The pictures after the dump, so every picture the dump knows is in them; once
  # more when a picture was replaced while they were read.
  partial="$dir/.$name.partial"
  pictures_partial="$dir/.$archive.partial"
  if pg_dump --no-owner --no-privileges --compress=gzip --file="$partial" &&
    { archive_pictures "$pictures_partial" || archive_pictures "$pictures_partial"; } &&
    mv "$pictures_partial" "$dir/$archive" && mv "$partial" "$dir/$name"; then
    echo "backup: wrote $dir/$name and $dir/$archive"
    heartbeat
  else
    rm -f "$partial" "$pictures_partial" "$dir/$archive"
    echo "backup: the backup failed, no backup written" >&2
    return 1
  fi
}

restore() {
  file="$dir/$(basename "$1")"
  [ -f "$file" ] || { echo "backup: no file $file" >&2; exit 1; }
  case "$file" in *.sql.gz) ;; *) echo "backup: name the dump, holiday-planner-<time>.sql.gz" >&2; exit 1 ;; esac
  archive="${file%.sql.gz}.pictures.tar.gz"
  # A backup from when the service ran as root may still be root's.
  for readable in "$file" "$archive"; do
    [ ! -e "$readable" ] || [ -r "$readable" ] || { echo "backup: may not read $readable as uid $(id -u): see the README" >&2; exit 1; }
  done
  # psql would load a truncated file up to the break and commit it: check the whole file first.
  if ! gunzip -t "$file" 2>/dev/null; then
    echo "backup: $file is damaged or incomplete; nothing restored" >&2
    exit 1
  fi
  # A dump from before pictures were backed up has none: then the picture folder stays as it is.
  if [ -f "$archive" ]; then
    if ! tar -tzf "$archive" >/dev/null 2>&1; then
      echo "backup: $archive is damaged or incomplete; nothing restored" >&2
      exit 1
    fi
    [ -d "$pictures" ] || { echo "backup: no picture folder $pictures; nothing restored" >&2; exit 1; }
  else
    echo "backup: no pictures archive $archive: the database only, the picture folder stays as it is" >&2
  fi
  wait_for_db || exit 1
  tables=$(psql -tAc "select count(*) from pg_tables where schemaname = 'public'")
  if [ "$tables" != 0 ]; then
    echo "backup: the database is not empty ($tables tables). A restore only goes into an empty database: see the README." >&2
    exit 1
  fi
  # The pictures are unpacked next to the folder's own first, and replace them only once the
  # database is in: both come back, or neither.
  staging="$pictures/.restore.partial"
  if [ -f "$archive" ]; then
    rm -rf "$staging"
    mkdir "$staging"
    if ! tar -xzf "$archive" -C "$staging"; then
      rm -rf "$staging"
      echo "backup: the pictures could not be unpacked; nothing restored" >&2
      exit 1
    fi
  fi
  if ! gunzip -c "$file" | psql --quiet -v ON_ERROR_STOP=1 --single-transaction --output=/dev/null; then
    rm -rf "$staging"
    echo "backup: the database could not be loaded; nothing restored" >&2
    exit 1
  fi
  if [ -f "$archive" ]; then
    picture_files "$pictures" -delete
    picture_files "$staging" -exec mv {} "$pictures/" \;
    rm -rf "$staging"
  fi
  echo "backup: restored $file"
}

case "${1:-daily}" in
  daily)
    # Checked here too: failing only after the first dump would make the restarts dump again and again.
    check_keep_days
    check_heartbeat_url
    echo "backup: a dump now and then every 24 hours to $dir, keeping $keep_days days"
    while true; do
      # Old dumps go only after a good one. A failed dump is logged and tried again the next day.
      if dump; then prune || true; else echo "backup: no old dumps deleted" >&2; fi
      sleep 86400
    done
    ;;
  now) check_heartbeat_url; dump ;;
  restore) restore "${2:?usage: restore <file in the backup folder>}" ;;
  prune) prune ;;
  *) echo "usage: backup.sh [daily|now|restore <file>|prune]" >&2; exit 1 ;;
esac
