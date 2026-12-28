#!/bin/bash
# Validates setup-server.alloy with the pinned Alloy image (the one place it is pinned), then runs
# its log pipelines there over sample lines of Docker's json-file logs and of Caddy's access log and
# checks what they would send: bash scripts/setup-server.alloy-test.sh
# The pin is the version the server's apt repository installed at the time of writing.
# The pipelines: the configuration up to its loki.write, reading the samples instead of
# /var/lib/docker and /var/log/caddy, and handing the lines to loki.echo, which prints them. Needs Docker; removes its container when done.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
image=grafana/alloy:v1.22.0
name="holiday-planner-test-alloy-$$"
work=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
fail() { echo "alloy-test: FAIL, $*" >&2; echo "$out" >&2; exit 1; }
out=""

# The syntax, the components and their arguments.
docker run --rm --user 65534 -v "$here:/scripts:ro" "$image" validate /scripts/setup-server.alloy ||
  fail "alloy validate does not accept setup-server.alloy"

mkdir -p "$work/logs/caddy"
line() { printf '{"log":"%s\\n","stream":"%s",%s"time":"2026-12-05T16:45:14.000000000Z"}\n' "$1" "$2" "$3"; }
attrs() { printf '"attrs":{"com.docker.compose.project":"%s","com.docker.compose.service":"%s"},' "$1" "$2"; }
line "api listening on 3001" stdout "$(attrs holiday-planner api)" >"$work/logs/api-json.log"
line "Failed to proxy http://api:3001/invites/Tok3nSecret129/accept Error: connect ECONNREFUSED" stderr \
  "$(attrs holiday-planner web)" >"$work/logs/web-json.log"
line "GET /invite/Tok3nSecret129b?x=1&u=%2FInvite%2FTok3nSecret129c" stdout "$(attrs holiday-planner web)" >>"$work/logs/web-json.log"
line "another app's line" stdout "$(attrs recipes web)" >"$work/logs/other-json.log"
line "a line without attrs" stdout "" >"$work/logs/old-json.log"
# Caddy's access log: a token in fields its site block does not redact, a line too old, a rotated file.
now=$(date +%s)
request() { printf '{"ts":%s.12512,"request":{"remote_ip":"192.0.2.7","uri":"%s","headers":{"User-Agent":["%s"]}},"status":%s}\n' "$@"; }
request "$now" '/invite//Tok3nSecret193?u=%2Finvite%2FTok3nSecret193' '\"/INVITE/Tok3nSecret193\"' 500 >"$work/logs/caddy/planner.example.nl.access.log"
request "$((now - 8 * 86400))" /too-old curl 200 >>"$work/logs/caddy/planner.example.nl.access.log"
request "$now" /rotated curl 200 >"$work/logs/caddy/planner.example.nl.access-2026-12-05T16-45-14.000-size.log"

sed -n '/^loki\.write/q;p' "$here/setup-server.alloy" |
  sed -e 's|/var/lib/docker/containers/\*/\*-json.log|/samples/*-json.log|' \
    -e 's|/var/log/caddy/|/samples/caddy/|' \
    -e 's|loki\.write\.grafana_cloud\.receiver|loki.echo.out.receiver|' >"$work/config.alloy"
echo 'loki.echo "out" { }' >>"$work/config.alloy"
if ! grep -q '/samples/\*' "$work/config.alloy" || ! grep -q '/samples/caddy/' "$work/config.alloy" || ! grep -q 'loki.echo.out.receiver' "$work/config.alloy"; then
  out=$(cat "$work/config.alloy")
  fail "the configuration no longer has the path or the loki.write this test replaces"
fi
chmod -R a+rX "$work"

docker run -d --name "$name" --user 65534 -v "$work/logs:/samples:ro" -v "$work/config.alloy:/config.alloy:ro" \
  "$image" run --storage.path=/tmp/alloy /config.alloy >/dev/null
out=""
for _ in {1..30}; do
  out=$(docker logs "$name" 2>&1 | grep 'component_id=loki.echo.out' || true)
  [[ $(grep -c 'received log entry' <<<"$out") -ge 4 ]] && break
  sleep 1
done
sleep 2
out=$(docker logs "$name" 2>&1 | grep 'component_id=loki.echo.out' || true)

[[ $(grep -c 'received log entry' <<<"$out") == 4 ]] || fail "expected exactly 4 lines sent (another project's, one without attrs, a week-old one and a rotated file's dropped)"
grep -qF 'labels="{project=\"holiday-planner\", service=\"api\", stream=\"stdout\"}" entry="api listening on 3001\n"' <<<"$out" ||
  fail "the api line is not sent with its labels"
grep -qF 'labels="{project=\"holiday-planner\", service=\"web\", stream=\"stderr\"}" entry="Failed to proxy http://api:3001/invites/REDACTED/accept' <<<"$out" ||
  fail "the web line is not sent with its labels and its token redacted"
grep -qF 'labels="{project=\"holiday-planner\", service=\"web\", stream=\"stdout\"}" entry="GET /invite/REDACTED?x=1&u=%2FInvite%2FREDACTED\n"' <<<"$out" ||
  fail "the invitation page's line is not sent with its token redacted"
caddy=$(grep -F 'service=\"caddy\"' <<<"$out") || fail "the access log's line is not sent with its label"
grep -qF 'labels="{filename=\"/samples/caddy/planner.example.nl.access.log\", service=\"caddy\"}"' <<<"$caddy" ||
  fail "the access log's line has other labels than its file and service"
sent=$(request "$now" '/invite//REDACTED?u=%2Finvite%2FREDACTED' '\"/INVITE/REDACTED\"' 500 | sed 's/[\"]/\\&/g')
grep -qF "$sent" <<<"$caddy" ||
  fail "the access log's line is not sent whole with its tokens redacted"
grep -qF '.125Z' <<<"$caddy" || fail "the access log's line does not have the time of its request"
if grep -q 'Tok3nSecret\|another app\|without attrs' <<<"$out"; then fail "a token or a dropped line was sent"; fi
echo "alloy-test: the app's and Caddy's lines are sent with their service, the token redacted, the others dropped"
