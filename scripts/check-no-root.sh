#!/bin/sh
# Fails when a service of a running compose project runs as root (NFR-26). Every service the
# compose file names is asked, so a new service is checked without being listed here; one that
# is not running fails too, so it cannot slip past. The arguments go to `docker compose`:
#   sh scripts/check-no-root.sh -f docker-compose.test.yml
# `id -u` through `exec` runs as the user the container itself runs as, which is also the user its
# main process starts as. Self-check: scripts/check-no-root.selftest.sh.
# Known limits: only the first replica of a service is asked, a service behind a profile that is
# not active is not listed, and group 0 and `privileged` are not looked at.
set -eu

services=$(docker compose "$@" config --services)
[ -n "$services" ] || { echo "check-no-root: the compose file names no services" >&2; exit 1; }
failed=0
for service in $services; do
  if ! uid=$(docker compose "$@" exec -T "$service" id -u </dev/null); then
    echo "check-no-root: $service: not running, or its user could not be read" >&2
    failed=1
    continue
  fi
  case "$uid" in
    0) echo "check-no-root: $service runs as root" >&2; failed=1 ;;
    '' | *[!0-9]*) echo "check-no-root: $service: its user could not be read (id -u answered '$uid')" >&2; failed=1 ;;
    *) echo "check-no-root: $service runs as uid $uid" ;;
  esac
done
exit "$failed"
