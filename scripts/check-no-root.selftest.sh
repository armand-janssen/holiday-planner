#!/bin/sh
# Self-check of scripts/check-no-root.sh, on a throw-away project of small containers: one as
# root, one not, one whose `id -u` answers no number. The image is the database's, which the test
# stack has pulled already. Needs Docker; removes its project and folder when done.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
project="holiday-planner-test-no-root-selftest-$$"
cleanup() {
  docker compose -p "$project" -f "$work/compose.yml" down -t 0 >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() { echo "selftest: FAIL, $1" >&2; cat "$work/out" >&2; exit 1; }

# The sed lines below cut user-only.yml and no-number.yml out of the compose file below by line number: keep its
# layout, or change them with it.
cat >"$work/compose.yml" <<'YAML'
services:
  as-root:
    image: postgres:18-alpine
    command: ["sleep", "300"]
  as-user:
    image: postgres:18-alpine
    user: "1000:1000"
    command: ["sleep", "300"]
  # An `id` first on the PATH that prints a name, not a number.
  no-number:
    image: postgres:18-alpine
    user: "1000:1000"
    environment:
      PATH: /tmp/fake:/usr/local/bin:/usr/bin:/bin
    command: ["sh", "-c", "mkdir /tmp/fake && printf '#!/bin/sh\\necho nobody\\n' > /tmp/fake/id && chmod +x /tmp/fake/id && exec sleep 300"]
    healthcheck:
      test: ["CMD", "test", "-x", "/tmp/fake/id"]
      interval: 1s
YAML
sed -n '1p;5,8p' "$work/compose.yml" >"$work/user-only.yml"
sed -n '1p;9,$p' "$work/compose.yml" >"$work/no-number.yml"

docker compose -p "$project" -f "$work/compose.yml" up -d --wait >"$work/out" 2>&1 || fail "the containers did not start"

# A root service fails, by name; the other one is reported as fine.
if sh "$here/check-no-root.sh" -p "$project" -f "$work/compose.yml" >"$work/out" 2>&1; then fail "a root service passed"; fi
grep -q '^check-no-root: as-root runs as root$' "$work/out" || fail "the root service is not named"
grep -q '^check-no-root: as-user runs as uid 1000$' "$work/out" || fail "the non-root service is not reported"

# Only non-root services: it passes.
sh "$here/check-no-root.sh" -p "$project" -f "$work/user-only.yml" >"$work/out" 2>&1 || fail "a non-root project failed"

# An answer that is no number fails.
if sh "$here/check-no-root.sh" -p "$project" -f "$work/no-number.yml" >"$work/out" 2>&1; then fail "an answer that is no number passed"; fi
grep -q "^check-no-root: no-number: its user could not be read" "$work/out" || fail "the service without a number is not named"

# A service of the file that is not running fails.
docker compose -p "$project" -f "$work/compose.yml" stop -t 0 as-user >/dev/null 2>&1
if sh "$here/check-no-root.sh" -p "$project" -f "$work/user-only.yml" >"$work/out" 2>&1; then fail "a stopped service passed"; fi
grep -q '^check-no-root: as-user: not running' "$work/out" || fail "the stopped service is not named"

echo "selftest: check-no-root.sh passed all 4 cases"
