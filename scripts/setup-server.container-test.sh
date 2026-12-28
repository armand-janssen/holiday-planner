#!/bin/bash
# Runs setup-server.sh for real in a throw-away, non-privileged ubuntu:24.04 container and checks
# what a server cannot show twice: bash scripts/setup-server.container-test.sh
# Takes a few minutes (it installs Docker, Caddy, fail2ban and Alloy there), so it is not part of CI. The
# container has no systemd: services are not started, and the script prints each systemctl call it
# skips, which is what this checks. Nor can it turn swap on: a stand-in swapon records what the
# script turns on (and hides the host's swap), so this checks the swap file the script makes, its
# fstab line and swappiness, not that the kernel uses it. A local Loki stands in for Grafana Cloud.
# Needs Docker; removes its containers and network when done.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
name="holiday-planner-test-setup-server-run-$$"
trap 'docker rm -f "$name" "$name-loki" >/dev/null 2>&1 || true; docker network rm "$name" >/dev/null 2>&1 || true' EXIT
docker network create "$name" >/dev/null
docker run -d --name "$name-loki" --network "$name" grafana/loki:3.4.2 >/dev/null
# The capability is the one the unit gives Alloy; only step 12 hands it on.
docker run -d --name "$name" --network "$name" --cap-add DAC_READ_SEARCH -e "LOKI=http://$name-loki:3100" ubuntu:24.04 sleep infinity >/dev/null
docker cp "$here/setup-server.sh" "$name:/root/setup-server.sh"
docker cp "$here/setup-server.alloy" "$name:/root/setup-server.alloy"
docker cp "$here/deploy.sh" "$name:/root/deploy.sh"

docker exec -i "$name" bash -s <<'CHECKS'
set -euo pipefail
fail() { echo "container-test: FAIL, $1" >&2; printf '%s\n' "$out" | grep '^setup-server' >&2; exit 1; }
has() { grep -qxF "setup-server: $1" <<<"$out" || fail "no line '$1'"; }
lacks() { if grep -q "$1" <<<"$out"; then fail "a line with '$1'"; fi; }
run() { out=$(bash /root/setup-server.sh "$@" 2>&1); }
reloads() {
  has "skipped (no systemd): systemctl try-reload-or-restart ssh"
  has "skipped (no systemd): systemctl reload-or-restart caddy"
  has "skipped (no systemd): systemctl restart fail2ban"
}
apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null 2>&1
# A small swap file; the stand-in swapon (before /usr/sbin in PATH) lists what it turned on.
export SWAP_MB=64
printf '%s\n' '#!/bin/bash' 'if [[ $1 == --show* ]]; then cat /root/swaps 2>/dev/null || true; else echo "$1" >>/root/swaps; fi' >/usr/local/sbin/swapon
chmod 755 /usr/local/sbin/swapon

echo "1. root has no key: password logins stay on, and the run fails saying so"
if run planner.example.test 3710; then fail "it passed without a key"; fi
has "WARNING: root has no key in /root/.ssh/authorized_keys, so password logins stay on. Add a key and run this script again."
[[ ! -e /etc/ssh/sshd_config.d/10-keys-only.conf ]] || fail "keys-only was switched on without a key"
echo "   and, first, the swap file: made, turned on, in fstab, with a low swappiness"
has "created swap /swapfile of 64 MB"
[[ $(stat -c '%a %U %s' /swapfile) == "600 root $((64 * 1024 * 1024))" ]] || fail "the swap file is not 64 MB, root's only: $(stat -c '%a %U %s' /swapfile)"
[[ $(dd if=/swapfile bs=1 skip=$(($(getconf PAGESIZE) - 10)) count=10 2>/dev/null) == SWAPSPACE2 ]] || fail "the swap file has no mkswap signature"
[[ $(cat /root/swaps) == /swapfile ]] || fail "swapon was not called on /swapfile: $(cat /root/swaps)"
grep -qx '/swapfile none swap sw 0 0' /etc/fstab || fail "the swap file is not in /etc/fstab"
grep -qx 'vm.swappiness = 10' /etc/sysctl.d/60-swappiness.conf || fail "swappiness is not set"
has "skipped (no systemd): systemctl restart systemd-sysctl"

echo "2. with a key: keys only, and the rest of the first run is finished"
mkdir -p -m 700 /root/.ssh && ssh-keygen -q -t ed25519 -N '' -f /root/key && cp /root/key.pub /root/.ssh/authorized_keys
run planner.example.test 3710 || fail "the run with a key failed"
has "wrote /etc/ssh/sshd_config.d/10-keys-only.conf"
[[ $(sshd -T | grep -i '^passwordauthentication ') == "passwordauthentication no" ]] || fail "sshd still takes passwords"
reloads
has "skipped Grafana Alloy: no /etc/grafana-cloud.env (see Monitoring in the README)"
echo "   and the deploy button's timer, which only root may change, in units systemd accepts"
has "skipped (no systemd): systemctl enable holiday-planner-deploy.timer"
has "skipped (no systemd): systemctl restart holiday-planner-deploy.timer"
cmp -s /root/deploy.sh /usr/local/sbin/holiday-planner-deploy || fail "the installed script is not the repository's"
[[ $(stat -c '%a %U' /usr/local/sbin/holiday-planner-deploy) == "755 root" ]] || fail "the installed script is not root's, or cannot run"
units=$(systemd-analyze verify /etc/systemd/system/holiday-planner-deploy.{service,timer} 2>&1) || fail "systemd does not accept the units: $units"

echo "3. again: nothing written (swap left as it is), Docker not restarted, ssh and Caddy reloaded, fail2ban restarted"
touch /root/marker
run planner.example.test 3710 || fail "the second run failed"
lacks "^setup-server: wrote"
lacks "systemctl restart docker"
has "unchanged swap /swapfile"
lacks "systemd-sysctl"
[[ $(cat /root/swaps) == /swapfile ]] || fail "swapon was called again: $(cat /root/swaps)"
reloads
changed=$(find /etc /home /usr/local /var/log/caddy /swapfile -newer /root/marker)
[[ -z $changed ]] || fail "the second run changed: $changed"

echo "4. another port: the site file is rewritten and Caddy reloaded"
run planner.example.test 3711 || fail "the run with another port failed"
has "wrote /etc/caddy/sites/planner.example.test.caddy"
grep -qx $'\treverse_proxy 127.0.0.1:3711 {' /etc/caddy/sites/planner.example.test.caddy || fail "the site does not forward to 3711"
reloads

echo "5. another jail value (a newer script): the jail is rewritten and fail2ban restarted"
sed 's/^MAX_RETRY=5$/MAX_RETRY=6/' /root/setup-server.sh >/root/newer.sh
out=$(bash /root/newer.sh planner.example.test 3711 2>&1) || fail "the newer script failed"
has "wrote /etc/fail2ban/jail.d/holiday-planner.local"
grep -qx 'maxretry = 6' /etc/fail2ban/jail.d/holiday-planner.local || fail "the jail does not have the new value"
reloads

echo "6. Docker's settings changed by hand: written back, and only then Docker restarted"
echo '{}' >/etc/docker/daemon.json
run planner.example.test 3711 || fail "the run after the hand change failed"
has "wrote /etc/docker/daemon.json"
has "skipped (no systemd): systemctl restart docker"
echo "7. Grafana Cloud's keys (invented) readable by others: Alloy installed with the configuration, the"
echo "   keys made root's only and read by systemd as the unit's environment file; again: nothing written, Alloy restarted (a new key)"
printf '%s\n' GCLOUD_HOSTED_METRICS_URL=https://metrics.example.test/api/prom/push GCLOUD_HOSTED_METRICS_ID=1 \
  GCLOUD_HOSTED_LOGS_URL=https://logs.example.test/loki/api/v1/push GCLOUD_HOSTED_LOGS_ID=2 GCLOUD_RW_API_KEY=invented-129 >/etc/grafana-cloud.env
chmod 644 /etc/grafana-cloud.env
run planner.example.test 3711 || fail "the run with the keys failed"
has "wrote /etc/alloy/config.alloy"
has "wrote /etc/systemd/system/alloy.service.d/holiday-planner.conf"
has "skipped (no systemd): systemctl restart alloy"
command -v alloy >/dev/null || fail "Alloy is not installed"
cmp -s /root/setup-server.alloy /etc/alloy/config.alloy || fail "the configuration is not the repository's"
[[ $(stat -c '%a %U' /etc/grafana-cloud.env) == "600 root" ]] || fail "the keys file is readable by others"
grep -qx 'EnvironmentFile=/etc/grafana-cloud.env' /etc/systemd/system/alloy.service.d/holiday-planner.conf || fail "the unit does not read the keys"
if grep -rq invented-129 /etc/alloy /etc/systemd; then fail "the key is in a file Alloy reads"; fi
run planner.example.test 3711 || fail "the rerun with the keys failed"
lacks "^setup-server: wrote"
has "skipped (no systemd): systemctl restart alloy"
echo "8. stopped halfway: the swap on, its fstab line gone and the last line without a newline: only the line added, on a line of its own"
sed -i '\|^/swapfile[[:space:]]|d' /etc/fstab
before=$(cat /etc/fstab)
printf '%s' "$before" >/etc/fstab
run planner.example.test 3711 || fail "the run without the fstab line failed"
has "unchanged swap /swapfile"
has "wrote /etc/fstab"
lacks "created swap"
[[ $(cat /etc/fstab) == "$before"$'\n/swapfile none swap sw 0 0' ]] || fail "fstab is not the old one plus the swap line: $(cat /etc/fstab)"
[[ $(cat /root/swaps) == /swapfile ]] || fail "swapon was called again: $(cat /root/swaps)"

echo "9. stopped halfway: a leftover swap file, not on: replaced by a new one, fstab left as it is"
: >/root/swaps && rm /swapfile && head -c 1000 /dev/zero >/swapfile && chmod 644 /swapfile
fstab=$(cat /etc/fstab)
run planner.example.test 3711 || fail "the run with a leftover file failed"
has "created swap /swapfile of 64 MB"
[[ $(stat -c '%a %s' /swapfile) == "600 $((64 * 1024 * 1024))" ]] || fail "the leftover file was not replaced: $(stat -c '%a %s' /swapfile)"
[[ $(dd if=/swapfile bs=1 skip=$(($(getconf PAGESIZE) - 10)) count=10 2>/dev/null) == SWAPSPACE2 ]] || fail "the new swap file has no mkswap signature"
[[ $(cat /root/swaps) == /swapfile ]] || fail "swapon was not called on /swapfile: $(cat /root/swaps)"
[[ $(cat /etc/fstab) == "$fstab" ]] || fail "fstab changed: $(cat /etc/fstab)"

echo "10. a server with a swap of its own: no swap file, nothing written for swap"
echo /dev/sda3 >/root/swaps && rm /swapfile && sed -i '\|^/swapfile[[:space:]]|d' /etc/fstab
run planner.example.test 3711 || fail "the run with a swap of its own failed"
has "unchanged swap: the server has its own (/dev/sda3)"
[[ ! -e /swapfile ]] || fail "a swap file was made next to the server's own swap"
if grep -q swapfile /etc/fstab; then fail "the fstab line was written next to the server's own swap"; fi
echo "11. the site block in the installed Caddy: a failed login does not name the API's address, and fail2ban still finds it in the log"
printf '%s\n' '{' 'local_certs' 'skip_install_trust' 'admin off' '}' 'import /etc/caddy/sites/*.caddy' \
  'http://:3711 {' 'header X-Middleware-Rewrite http://api:3001/auth/login' 'respond 401' '}' >/root/live.caddyfile
caddy run --config /root/live.caddyfile --adapter caddyfile >/root/live.log 2>&1 &
caddy_pid=$!
answer=$(curl -sk --retry 10 --retry-all-errors --retry-delay 1 --resolve planner.example.test:443:127.0.0.1 \
  -o /dev/null -D - -X POST https://planner.example.test/api/auth/login) || { cat /root/live.log >&2; fail "Caddy did not answer"; }
kill "$caddy_pid" && wait "$caddy_pid" || true
grep -qi '^x-middleware-rewrite: app:///auth/login' <<<"$answer" || fail "the rewrite header is not masked: $answer"
if grep -q 'api:3001' <<<"$answer"; then fail "the answer names the API's address: $answer"; fi
grep -qF '"X-Middleware-Rewrite":["app:///auth/login"]' /var/log/caddy/planner.example.test.access.log ||
  fail "the access log does not hold the masked header: $(cat /var/log/caddy/planner.example.test.access.log)"
found=$(fail2ban-regex /var/log/caddy/planner.example.test.access.log /etc/fail2ban/filter.d/holiday-planner-login.conf)
grep -q '^Lines: 1 lines, 0 ignored, 1 matched' <<<"$found" ||
  fail "fail2ban does not find the failed login: $(cat /var/log/caddy/planner.example.test.access.log)"
echo "12. the whole chain, with the installed fail2ban, Caddy and Alloy (those two as their own users) and a local Loki: Alloy starts without any"
echo "    access log; then every request arrives once, across a rotation, at its own time and without a secret"
cat >/root/live.caddyfile <<'CADDY'
{
	local_certs
	skip_install_trust
	admin off
}
import /root/live-site.caddy
http://:3711 {
	@slash path_regexp invite ^((?:/api)?/invites?/[^/]+)/$
	header @slash Location {re.invite.1}
	header @slash Refresh "0;url={re.invite.1}"
	header Set-Cookie "session=S3cretCookie193"
	header /api/auth/login X-Middleware-Rewrite http://api:3001/auth/login
	respond @slash 308
	respond /api/auth/login 401
	respond /broken 500
	respond 200
}
CADDY
site=/etc/caddy/sites/planner.example.test.caddy log=/var/log/caddy/planner.example.test.access.log
sed 's|^\(\t\toutput file .*\)$|\1 {\n\t\t\troll_size 1MiB\n\t\t}|' "$site" >/root/live-site.caddy
grep -q roll_size /root/live-site.caddy || fail "the site block has no log line to add a small rotation to"
cp /root/live*.caddy* /var/lib/caddy/ && sed -i 's|/root/|/var/lib/caddy/|' /var/lib/caddy/live.caddyfile
as() { local user=$1; shift; setpriv --reuid "$user" --regid "$user" --init-groups "$@"; }
loki() { curl -sfG "$LOKI/loki/api/v1/$1" "${@:2}"; }
count() { loki query --data-urlencode "query=sum(count_over_time({service=\"caddy\"} $1 [1h]))" | python3 -c 'import json,sys; r=json.load(sys.stdin)["data"]["result"]; print(r[0]["value"][1] if r else 0)'; }
until_is() { local want=$1 got; for _ in {1..60}; do got=$("${@:2}" || true); [[ $got == "$want" ]] && return; sleep 1; done; fail "'${*:2}' gives '$got', not '$want': $(tail -5 /root/alloy.log)"; }

mv /var/log/caddy /root/caddy-logs
(set -a; . /etc/grafana-cloud.env; GCLOUD_HOSTED_LOGS_URL=$LOKI/loki/api/v1/push; cd /var/lib/alloy
  as alloy --inh-caps +dac_read_search --ambient-caps +dac_read_search alloy run --storage.path=/var/lib/alloy/data /etc/alloy/config.alloy) >/root/alloy.log 2>&1 &
until_is "Alloy is ready." curl -s 127.0.0.1:12345/-/ready
mv /root/caddy-logs /var/log/caddy
[[ $(stat -c '%a %U' "$log") == "600 caddy" ]] || fail "the access log is not the caddy user's only"
if as alloy cat "$log" >/dev/null 2>&1; then fail "the alloy user can read the access log without the unit's right"; fi

# A line of before the site block's redaction, and one that Grafana Cloud would refuse as too old.
now=$(date +%s)
printf '{"ts":%s.25,"request":{"uri":"/x"},"resp_headers":{"Location":["/invite/Tok3nSecret193"]},"duration":0.1,"status":308}\n' "$((now - 60))" >"$log"
printf '{"ts":%s.25,"request":{"uri":"/too-old"},"status":200}\n' "$((now - 8 * 86400))" >>"$log"

# The address of this machine itself counts here, and the ban is only written to a file.
printf '%s\n' '[sshd]' 'enabled = false' '[holiday-planner-login]' 'ignoreself = false' 'action = dummy' >/etc/fail2ban/jail.d/zz-test.local
mkdir -p /run/fail2ban && fail2ban-client start >/dev/null
(cd /var/lib/caddy; HOME=/var/lib/caddy as caddy caddy run --config /var/lib/caddy/live.caddyfile --adapter caddyfile) >/root/live.log 2>&1 &
get() { curl -sk --path-as-is --resolve planner.example.test:443:127.0.0.1 -o /dev/null "${@:2}" "https://planner.example.test$1"; }
until_is 200 curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3711/   # not through the site: not logged
t=Tok3nSecret193
get "/invite/$t" -H "Referer: https://planner.example.test/invite/$t" -H "Next-Url: /invite/$t" -H "Next-Router-State-Tree: %5B%22$t%22%5D"
get "/invite/$t/"
get "/api/invites/$t/"
get "/invite//$t"
get "/?u=https%3A%2F%2Fplanner.example.test%2Finvite%2F$t" -A "Bot (https://planner.example.test/invite/$t)" -H "X-Any: \"/invite/$t\""
get /cookies -H 'Cookie: session=S3cretCookie193' -H 'Authorization: Bearer S3cretCookie193' -H 'Proxy-Authorization: Basic S3cretCookie193'
get /api/auth/login --data 'username=test&password=S3cretPassw0rd193'
get /broken
until_is 9 count ''   # with the line of before
for header in '"Location":["/invite/REDACTED"]' '"Refresh":["0;url=/invite/REDACTED"]' '"Location":["/api/invites/REDACTED"]'; do
  grep -qF "$header" "$log" || fail "Caddy does not log $header"
done
grep -q "$t" "$log" || fail "nothing left for Alloy to redact, so this no longer tests that"

# One rotation, as at 100 MB: Alloy misses a file that comes and goes between two of its looks.
pad=$(printf '%02000d' 0)
get "/fill/[1-500]" -H "X-Pad: $pad" -w ''
for _ in 1 2 3; do get /api/auth/login --data x; done
ls /var/log/caddy/planner.example.test.access-*.log* >/dev/null || fail "Caddy did not rotate: $(ls -l /var/log/caddy)"
[[ $(stat -c '%a %U' "$log") == "600 caddy" ]] || fail "the new access log is not the caddy user's only"
until_is 512 count ''
# The README's queries: failed logins, 5xx, slow requests.
until_is 4 count '|~ "\"X-Middleware-Rewrite\":\\[\"[a-z]+://[^\"]*/auth/login" | json status="status", method="request.method" | method="POST" | status=~"401|429"'
until_is 1 count '| json status="status" | status >= 500'
until_is 0 count '| json seconds="duration" | seconds > 2'
until_is 512 count '| json seconds="duration" | seconds < 2'
until_is 4 bash -c "fail2ban-client status holiday-planner-login | sed -n 's/.*Total failed:[[:space:]]*//p'"
loki query_range --data-urlencode 'query={service="caddy"} != "/fill/"' --data-urlencode limit=100 >/root/sent.json
if grep -iE 'Tok3nSecret|S3cret' /root/sent.json; then fail "a secret was sent"; fi
if grep -q too-old /root/sent.json; then fail "a line older than a week was sent"; fi
python3 - <<'PY' || fail "the lines sent are not right"
import json
streams = json.load(open("/root/sent.json"))["data"]["result"]
extra = set().union(*(s["stream"] for s in streams)) - {"service", "service_name", "filename", "detected_level"}
assert not extra, extra
for stream in streams:
    for ns, line in stream["values"]:
        assert abs(int(ns) / 1e9 - json.loads(line)["ts"]) < 0.001, (ns, line)
PY
echo "container-test: all twelve right"
CHECKS
