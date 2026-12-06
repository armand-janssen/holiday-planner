#!/bin/sh
# Self-check of image-sizes.sh with a stand-in `docker` that answers du for made-up images:
# sh scripts/image-sizes.test.sh
set -u

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The stand-in prints the KiB of `du -sxk /` for the image named in its arguments; any other call
# fails, and an unknown image fails with Docker's own words. empty, zero and fraction stand for a
# du that answers without a usable size.
cat > "$work/docker" <<'EOF'
#!/bin/sh
case " $* " in
  *" --pull never "*" --entrypoint du "*" -sxk "*) ;;
  *) echo "stand-in docker: not a du call: $*" >&2; exit 2 ;;
esac
for arg; do
  case $arg in
    small) echo "97657	/"; exit 0 ;;
    large) echo "292969	/"; exit 0 ;;
    empty) exit 0 ;;
    zero) echo "0	/"; exit 0 ;;
    fraction) echo "1.5	/"; exit 0 ;;
  esac
done
echo "Unable to find image 'absent:latest' locally" >&2
exit 125
EOF
chmod +x "$work/docker"

failures=0
check() { # description, then a command that must succeed
  description=$1
  shift
  if "$@"; then echo "ok   $description"; else echo "FAIL $description"; failures=$((failures + 1)); fi
}
runfile() { # limits file; sets status, and fills out, err and summary
  : > "$work/summary"
  PATH="$work:$PATH" GITHUB_STEP_SUMMARY="$work/summary" sh "$here/image-sizes.sh" "$1" > "$work/out" 2> "$work/err"
  status=$?
}
run() { # limits file contents, written as given: a last newline only when it is in them
  printf '%s' "$1" > "$work/limits"
  runfile "$work/limits"
}

# 97657 KiB is 100 MB (of 1,000,000 bytes), 292969 KiB is 300 MB.
run "# a comment
small 100
large 330
"
check "under or at the limit passes" [ "$status" -eq 0 ]
check "no error when under the limit" [ ! -s "$work/err" ]
check "the table is written to the summary" diff "$work/summary" - <<'EOF'
## Image sizes

| Image | Size (MB) | Limit (MB) |
|---|---:|---:|
| small | 100 | 100 |
| large | 300 | 330 |
EOF
check "the table is also printed" cmp -s "$work/out" "$work/summary"

run "small 100
large 299
"
check "over the limit fails" [ "$status" -eq 1 ]
check "the message names the image and both numbers" \
  grep -qx '::error::Image large is 300 MB, above its limit of 299 MB' "$work/err"
check "the table is still written when failing" grep -qx '| large | 300 | 299 |' "$work/summary"

run "absent 50
"
check "a missing image fails" [ "$status" -eq 1 ]
check "the message names the missing image with Docker's own words" \
  grep -qx "::error::Image absent has no size (limit 50 MB): Unable to find image 'absent:latest' locally " "$work/err"

for image in empty zero fraction; do
  run "$image 50
"
  check "a du answer without a usable size ($image) fails" [ "$status" -eq 1 ]
  check "it counts as no size, not 0 ($image)" grep -q "::error::Image $image has no size (limit 50 MB): du printed" "$work/err"
  check "the table says missing ($image)" grep -qx "| $image | missing | 50 |" "$work/summary"
done

run "small 100
large 330"
check "a last line without a newline is read" grep -qx '| large | 300 | 330 |' "$work/summary"

run "small 1OO
"
check "a limit that is not all digits fails" [ "$status" -eq 1 ]
check "the message names that line" grep -qx '::error::The line "small 1OO" in .*/limits has no limit in whole MB' "$work/err"

run "small 100000
"
check "a limit of more than 5 digits fails" [ "$status" -eq 1 ]
check "the message names the line with the long limit" grep -q '::error::The line "small 100000" in .*/limits has no limit in whole MB' "$work/err"

run "small
"
check "a line without a limit fails" [ "$status" -eq 1 ]
check "the message names the line without a limit" grep -q '::error::The line "small " in .*/limits has no limit' "$work/err"

runfile "$work/no-such-file"
check "a missing limits file fails" [ "$status" -eq 1 ]
check "the message names the missing file" grep -q '::error::The limits file .*/no-such-file cannot be read' "$work/err"

run "# only a comment
"
check "a limits file without images fails" [ "$status" -eq 1 ]
check "the message says no image is named" grep -q '::error::The limits file .*/limits names no image' "$work/err"

if [ "$failures" -ne 0 ]; then echo "$failures failed"; exit 1; fi
echo "all passed"
