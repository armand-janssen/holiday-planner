#!/bin/sh
# Self-check of ghcr-cleanup.sh with a stand-in `gh` that lists made-up versions and records each
# deletion instead of making it: sh scripts/ghcr-cleanup.test.sh
set -u

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The listing comes from $work/page1 and $work/page2, as gh --paginate prints two pages; a DELETE
# is written to $work/deleted, or fails for the id in $work/faildelete. With $work/fail present
# the listing fails.
cat > "$work/gh" <<'EOF'
#!/bin/sh
dir=$(dirname "$0")
case "$*" in
  "api --paginate /users/robin/packages/container/trips-web/versions?per_page=100")
    [ -e "$dir/fail" ] && { echo "HTTP 404: Not Found" >&2; exit 1; }
    cat "$dir/page1" "$dir/page2" ;;
  "api --method DELETE /users/robin/packages/container/trips-web/versions/"*)
    call="$*"
    id=${call##*/}
    if [ "$id" = "$(cat "$dir/faildelete" 2>/dev/null)" ]; then echo "HTTP 500: Server Error" >&2; exit 1; fi
    echo "$id" >> "$dir/deleted" ;;
  *) echo "stand-in gh: unexpected call: $*" >&2; exit 2 ;;
esac
EOF
chmod +x "$work/gh"

failures=0
check() { # description, then a command that must succeed
  description=$1
  shift
  if "$@"; then echo "ok   $description"; else echo "FAIL $description"; failures=$((failures + 1)); fi
}
version() { # id, day of December, tags as a JSON array
  printf '{"id":%s,"name":"sha256:%s","created_at":"2026-12-%02dT10:00:00Z","metadata":{"package_type":"container","container":{"tags":%s}}}' "$1" "$1" "$2" "$3"
}
run() { # KEEP; sets status and fills out, err and deleted
  rm -f "$work/deleted" "$work/fail" "$work/faildelete"
  [ -n "${FAILDELETE:-}" ] && echo "$FAILDELETE" > "$work/faildelete"
  [ -n "${FAIL:-}" ] && : > "$work/fail"
  PATH="$work:$PATH" DRY_RUN="${DRY:-0}" sh "$here/ghcr-cleanup.sh" robin trips-web "$1" > "$work/out" 2> "$work/err"
  status=$?
  touch "$work/deleted"
}
deleted() { # the ids that must have been deleted, one per line
  printf '%s' "$1" | diff "$work/deleted" -
}

# Eight versions over two pages, out of order; 8 is the newest, tagged main.
printf '[%s,%s,%s,%s]' "$(version 3 3 '["c3"]')" "$(version 8 8 '["c8","main"]')" \
  "$(version 1 1 '["c1"]')" "$(version 6 6 '["c6"]')" > "$work/page1"
printf '[%s,%s,%s,%s]' "$(version 5 5 '["c5"]')" "$(version 2 2 '["c2"]')" \
  "$(version 7 7 '["c7"]')" "$(version 4 4 '["c4"]')" > "$work/page2"
run 5
check "eight versions keep five: succeeds" [ "$status" -eq 0 ]
check "the three oldest are deleted, oldest last" deleted "3
2
1
"
check "each version is printed, newest first" diff "$work/out" - <<'EOF'
trips-web:
keep 8 2026-12-08T10:00:00Z c8,main
keep 7 2026-12-07T10:00:00Z c7
keep 6 2026-12-06T10:00:00Z c6
keep 5 2026-12-05T10:00:00Z c5
keep 4 2026-12-04T10:00:00Z c4
delete 3 2026-12-03T10:00:00Z c3
delete 2 2026-12-02T10:00:00Z c2
delete 1 2026-12-01T10:00:00Z c1
EOF

# An assignment before a function call stays set in sh, hence the unset.
DRY=1 run 5
unset DRY
check "a dry run succeeds" [ "$status" -eq 0 ]
check "a dry run deletes nothing" deleted ""
check "a dry run prints the same plan" grep -qx "delete 1 2026-12-01T10:00:00Z c1" "$work/out"

# main on an old version, as after a rerun of an older commit's run: it stays.
printf '[%s,%s,%s,%s]' "$(version 3 3 '["c3"]')" "$(version 8 8 '["c8"]')" \
  "$(version 1 1 '["c1"]')" "$(version 6 6 '["c6"]')" > "$work/page1"
printf '[%s,%s,%s,%s]' "$(version 5 5 '["c5"]')" "$(version 2 2 '["c2","main"]')" \
  "$(version 7 7 '["c7"]')" "$(version 4 4 '["c4"]')" > "$work/page2"
run 5
check "main on an old version: succeeds" [ "$status" -eq 0 ]
check "main on an old version is kept" deleted "3
1
"

# production on a version with more than five newer ones, as when nobody pressed the deploy button
# for a while: it stays. The button's request (production-request) stays too, and is no version of
# the app: as the newest one it takes no place of the five, and makes no push before it an orphan.
printf '[%s,%s,%s,%s,%s]' "$(version 3 3 '["c3"]')" "$(version 8 8 '["c8","main"]')" "$(version 20 20 '["production-request"]')" \
  "$(version 1 1 '["c1","production"]')" "$(version 6 6 '["c6"]')" > "$work/page1"
printf '[%s,%s,%s,%s,%s]' "$(version 5 5 '["c5"]')" "$(version 2 2 '["c2"]')" \
  "$(version 7 7 '["c7"]')" "$(version 4 4 '["c4"]')" "$(version 9 9 '[]')" > "$work/page2"
run 5
check "production on the oldest version: succeeds" [ "$status" -eq 0 ]
check "production on the oldest version is kept, and so are the request, five versions and the newer untagged one" deleted "3
2
"
run 0
check "production is kept with a KEEP of 0 too" grep -qx "keep 1 2026-12-01T10:00:00Z c1,production" "$work/out"

# Same creation time: the higher id counts as newer.
printf '[%s,%s]' "$(version 10 1 '["a"]')" "$(version 11 1 '["b"]')" > "$work/page1"
printf '[]' > "$work/page2"
run 1
check "the same time: the lower id goes" deleted "10
"

# Five or fewer: nothing goes.
printf '[%s,%s,%s]' "$(version 1 1 '["c1"]')" "$(version 2 2 '["c2"]')" "$(version 3 3 '["c3","main"]')" > "$work/page1"
run 5
check "three versions: succeeds" [ "$status" -eq 0 ]
check "three versions: nothing deleted" deleted ""

# Untagged versions next to tagged ones, which do not count towards KEEP: one older than the
# newest tagged version is an orphan left by a re-run and goes; one newer than every tagged
# version may be a push whose tags the listing does not show yet, and stays.
printf '[%s,%s,%s]' "$(version 1 1 '["c1"]')" "$(version 9 9 '[]')" "$(version 5 5 '["c5","main"]')" > "$work/page1"
printf '[%s,%s]' "$(version 3 3 '["c3"]')" "$(version 2 2 '[]')" > "$work/page2"
run 2
check "untagged: succeeds" [ "$status" -eq 0 ]
check "untagged: the tagged beyond two and the older untagged one are deleted" deleted "1
2
"
check "untagged: the older one is printed as deleted" grep -qx "delete 2 2026-12-02T10:00:00Z (untagged)" "$work/out"
check "untagged: the one newer than every tagged one is kept" grep -qx "keep 9 2026-12-09T10:00:00Z (untagged)" "$work/out"
check "untagged: the newest two tagged are kept" grep -qx "keep 3 2026-12-03T10:00:00Z c3" "$work/out"

# Only untagged versions: none is older than a tagged one, so all stay.
printf '[%s,%s]' "$(version 1 1 '[]')" "$(version 2 2 '[]')" > "$work/page1"
printf '[]' > "$work/page2"
run 0
check "only untagged: nothing deleted" deleted ""

# Times with and without fractional seconds sort by time, not as text (where 10:00:00.500Z
# would come before 10:00:00Z); the ids run the other way, so the id cannot decide it.
printf '[%s,%s,%s]' \
  '{"id":30,"created_at":"2026-12-01T10:00:00Z","metadata":{"container":{"tags":["a"]}}}' \
  '{"id":20,"created_at":"2026-12-01T10:00:00.500Z","metadata":{"container":{"tags":["b"]}}}' \
  '{"id":10,"created_at":"2026-12-01T10:00:01Z","metadata":{"container":{"tags":["c"]}}}' > "$work/page1"
run 2
check "mixed precision: succeeds" [ "$status" -eq 0 ]
check "mixed precision: the oldest goes" deleted "30
"
printf '[%s,%s]' \
  '{"id":40,"created_at":"2026-12-01T10:00:00.250Z","metadata":{"container":{"tags":[]}}}' \
  '{"id":41,"created_at":"2026-12-01T10:00:00.750Z","metadata":{"container":{"tags":[]}}}' > "$work/page2"
run 3
check "mixed precision: untagged older than the newest tagged goes, a later fraction too" deleted "41
40
"
printf '[%s]' '{"id":42,"created_at":"2026-12-01T10:00:01.250Z","metadata":{"container":{"tags":[]}}}' > "$work/page2"
run 3
check "mixed precision: untagged a fraction after the newest tagged stays" deleted ""
printf '[]' > "$work/page2"

# A deletion that fails: the run fails and stops there.
printf '[%s,%s,%s,%s]' "$(version 1 1 '["c1"]')" "$(version 2 2 '["c2"]')" "$(version 3 3 '["c3"]')" \
  "$(version 4 4 '["c4","main"]')" > "$work/page1"
FAILDELETE=2 run 1
unset FAILDELETE
check "a failed deletion fails" [ "$status" -ne 0 ]
check "a failed deletion stops: the older one is not tried" deleted "3
"

# A listing that is not a list of versions: nothing is deleted.
for page in '{"message":"Not Found"}' '[{"id":1,"created_at":"2026-12-01T10:00:00Z"}]' \
  '[{"id":"1","created_at":"2026-12-01T10:00:00Z","metadata":{"container":{"tags":[]}}}]' '[null]' \
  '[{"id":1,"created_at":"2026-12-01 10:00","metadata":{"container":{"tags":["a"]}}}]'; do
  printf '%s' "$page" > "$work/page1"
  run 0
  check "listing $page fails" [ "$status" -ne 0 ]
  check "listing $page: nothing deleted" deleted ""
done
printf '[]' > "$work/page1"
run 0
check "an empty listing succeeds" [ "$status" -eq 0 ]
check "an empty listing deletes nothing" deleted ""

# A listing that fails: nothing is deleted, and the run fails.
FAIL=1 run 1
unset FAIL
check "a failed listing fails" [ "$status" -ne 0 ]
check "a failed listing: nothing deleted" deleted ""

# KEEP must be a whole number; the listing has versions that a KEEP of 0 or 1 would delete.
printf '[%s,%s,%s]' "$(version 1 1 '["c1"]')" "$(version 2 2 '["c2"]')" "$(version 3 3 '[]')" > "$work/page1"
for bad in "" -1 five 1.5; do
  run "$bad"
  check "KEEP \"$bad\" fails" [ "$status" -ne 0 ]
  check "KEEP \"$bad\": nothing deleted" deleted ""
done

if [ "$failures" -ne 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "All checks passed"
