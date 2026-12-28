#!/bin/bash
# Self-check of setup-server.sh, without a server: bash scripts/setup-server.test.sh
# - check_input, put, caddy_site, the "no key" path of ssh_keys_only and the keys file check of
#   monitoring (Alloy), the checks of swap_file before it writes, as plain functions;
# - the fail2ban filter against lines of Caddy 2.11's access log, written by the site block of
#   setup-server.sh in front of the test stack (Ubuntu 24.04, fail2ban 1.0.2).
#   setup-server.test-failed-logins.jsonl: wrong logins answered 401 and 429, also by paths the web
#   app tidies into the login (/api/auth/./login, /api/auth/x/%2e%2e/login, ...), one from an IPv6
#   address and one behind a trusted proxy (client_ip 203.0.113.9, remote_ip 127.0.0.1): every line
#   must match, on remote_ip. The last three are from the site block that masks the API's address
#   (app:///auth/login), the others from the one before it: the filter must match both. setup-server.test-other-requests.jsonl: the login page, a successful
#   login, other requests answered 401 (also with /auth/login in the query, in a User-Agent or in
#   forged request headers), /api/auth\login (404, not the login) and invitations: none may match;
#   no invitation token is in either file;
# - fail2ban-client --test on the generated filter and jail.
# Needs fail2ban (apt install fail2ban); without fail2ban-regex on this machine it runs itself in a
# throw-away ubuntu:24.04 container that installs it (about half a minute).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
if ! command -v fail2ban-regex >/dev/null; then
  exec docker run --rm --name "holiday-planner-test-setup-server-$$" -v "$here:/scripts:ro" ubuntu:24.04 \
    bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq fail2ban >/dev/null && bash /scripts/setup-server.test.sh'
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# shellcheck source=/dev/null # setup-server.sh, checked on its own
source "$here/setup-server.sh"
# Set by setup-server.sh's functions.
: "${changed:=0}" "${ssh_left_open:=0}"
fail() { echo "selftest: FAIL, $*" >&2; exit 1; }

# The input: only these reach the Caddyfile, the jail and file names.
(check_input planner.example.nl 3710) || fail "check_input refused planner.example.nl 3710"
for bad in 'x.nl{|3710' 'a b.nl|3710' 'planner.example.nl|0' 'planner.example.nl|65536' 'planner.example.nl|127.0.0.1:3710'; do
  if (check_input "${bad%|*}" "${bad#*|}") 2>/dev/null; then fail "check_input accepted '${bad%|*}' '${bad#*|}'"; fi
done

# put: written, then unchanged, and its report reaches the caller; through a pipe it refuses.
put "$work/file" 644 <<<"one" >/dev/null
[[ $changed == 1 && $(cat "$work/file") == one ]] || fail "put did not write a new file"
put "$work/file" 644 <<<"one" >/dev/null
[[ $changed == 0 ]] || fail "put wrote a file whose content was the same"
exec 7<"$work/file"
put "$work/file" 644 < <(echo two) >/dev/null
# A running script reads on in the file it was started from: put replaces a file, it does not write into it.
[[ $(cat <&7) == one ]] || fail "put wrote into the file in place"
exec 7<&-
[[ -z $(find "$work" -name '*.new') ]] || fail "put left its temporary file"
[[ $changed == 1 && $(cat "$work/file") == two ]] || fail "put did not report a changed file"
if echo three | put "$work/file" 644 2>/dev/null; then fail "put ran in a pipe"; fi
[[ $(cat "$work/file") == two ]] || fail "put wrote from a pipe"

# The site block forwards to the given port on the loopback address only, and logs no
# invitation token (what the redaction does to real requests is in the samples below).
site=$(caddy_site planner.example.nl 3711)
grep -qx $'\treverse_proxy 127.0.0.1:3711 {' <<<"$site" || fail "caddy_site forwards elsewhere"
# Only the text; what Caddy does with it: step 11 of setup-server.container-test.sh, run by hand after a change to the site block.
grep -qxF $'\t\theader_down X-Middleware-Rewrite "^[a-z]+://[^/?]*" "app://"' <<<"$site" || fail "caddy_site sends the API's own address to the visitor"
if grep -qi -- '-X-Middleware-Rewrite' <<<"$site"; then fail "caddy_site removes X-Middleware-Rewrite, which takes it out of the log fail2ban reads too"; fi
grep -qx $'\t\tStrict-Transport-Security "max-age=31536000"' <<<"$site" || fail "caddy_site sends no HSTS header"
grep -qx $'\t\t-X-Powered-By' <<<"$site" || fail "caddy_site keeps X-Powered-By"
for field in 'request>uri regexp (/invites?/)' 'request>headers>Referer delete' 'request>headers>Next-Url delete' \
  'request>headers>Next-Router-State-Tree delete' 'resp_headers>Location regexp (/invites?/)' \
  'resp_headers>Refresh regexp (/invites?/)' 'resp_headers>X-Middleware-Rewrite regexp (/invites?/)'; do
  grep -qF "$field" <<<"$site" || fail "caddy_site does not filter $field"
done

# A login key is a key line without a forced command (the backup pull's key is no login).
key='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGtest test@home'
printf '%s\n' "# $key" "command=\"rrsync -ro -munge /opt/holiday-planner/backups/\",restrict $key" \
  "no-pty,COMMAND=\"/bin/true\" $key" >"$work/keys"
if has_login_key "$work/keys"; then fail "a commented key or a forced-command key (command= or COMMAND=) counted as a login key"; fi
echo "$key" >>"$work/keys"
has_login_key "$work/keys" || fail "a plain key did not count as a login key"
printf '%s\n' "from=\"192.0.2.0/24\" $key" >"$work/keys"
has_login_key "$work/keys" || fail "a key with only from= did not count as a login key"
if has_login_key "$work/no-such-file"; then fail "a missing file counted as a login key"; fi

# An account that does not exist has no key: password logins stay on, and the script says so.
out=$(SUDO_USER=no-such-account-127 ssh_keys_only; echo "left open: $ssh_left_open")
[[ $out == *"WARNING: no-such-account-127 has no key"*"left open: 1" ]] || fail "ssh_keys_only with an unknown account: $out"

# Alloy: without the keys file it is skipped, saying so; with keys but without the configuration,
# or with a keys file that lacks one of its values, it stops before anything is installed, the keys
# made root's only first (chown is a no-op here: this test need not run as root). The pipeline
# itself: setup-server.alloy-test.sh.
out=$(ALLOY_KEYS=$work/no-keys monitoring)
[[ $out == "setup-server: skipped Grafana Alloy: no $work/no-keys (see Monitoring in the README)" ]] || fail "monitoring without keys: $out"
printf '%s\n' GCLOUD_HOSTED_METRICS_URL=https://metrics.example.test/api/prom/push GCLOUD_HOSTED_METRICS_ID=1 \
  GCLOUD_HOSTED_LOGS_URL=https://logs.example.test/loki/api/v1/push GCLOUD_HOSTED_LOGS_ID=2 GCLOUD_RW_API_KEY= >"$work/keys.env"
chmod 644 "$work/keys.env"
# shellcheck disable=SC2317,SC2329 # monitoring calls the chown
if out=$(chown() { :; }; ALLOY_KEYS=$work/keys.env ALLOY_CONFIG=$work/none.alloy monitoring 2>&1); then fail "monitoring went on without its configuration"; fi
[[ $out == "setup-server: $work/keys.env is there, but not Alloy's configuration $work/none.alloy" ]] || fail "monitoring without its configuration: $out"
[[ $(stat -c %a "$work/keys.env" 2>/dev/null || stat -f %Lp "$work/keys.env") == 600 ]] || fail "monitoring stopped and left the keys readable by others"
# shellcheck disable=SC2317,SC2329 # monitoring calls the chown
if out=$(chown() { :; }; ALLOY_KEYS=$work/keys.env monitoring 2>&1); then fail "monitoring went on with an empty key"; fi
[[ $out == "setup-server: $work/keys.env has no value for GCLOUD_RW_API_KEY" ]] || fail "monitoring with an empty key: $out"

# The deploy button's timer: skipped, saying so, when deploy.sh is not next to the script (cloud-init).
# With it: setup-server.container-test.sh. Alloy sends the log of the very unit the script installs.
out=$(DEPLOY_SCRIPT=$work/no-deploy.sh deploy_button)
[[ $out == "setup-server: skipped the deploy button: no $work/no-deploy.sh (see Deploy in the README)" ]] || fail "deploy_button without deploy.sh: $out"
grep -qF "\"_SYSTEMD_UNIT=$DEPLOY_UNIT.service\"" "$here/setup-server.alloy" || fail "Alloy does not read the log of $DEPLOY_UNIT.service"

# Swap: 2 GB by default; a wrong size, or 0, is refused or skipped; a server with a swap of its own
# keeps it; too little free disk stops it before anything is written. swapon is a stand-in here
# (this machine's own swap does not count); making the file: setup-server.container-test.sh.
[[ $SWAP_MB == 2048 ]] || fail "the swap file's default size is $SWAP_MB MB, not 2048"
SWAP_FILE=$work/swapfile
for bad in 2g -1 01 1000000 ''; do
  if out=$(SWAP_MB=$bad swap_file 2>&1); then fail "swap_file accepted SWAP_MB='$bad'"; fi
  [[ $out == "setup-server: SWAP_MB must be the swap file's size in MB (0 for none), not '$bad'" ]] || fail "swap_file with SWAP_MB='$bad': $out"
done
out=$(SWAP_MB=0 swap_file)
[[ $out == "setup-server: skipped swap: SWAP_MB=0" ]] || fail "swap_file with SWAP_MB=0: $out"
# shellcheck disable=SC2317,SC2329 # swap_file calls the swapon
out=$(swapon() { printf '%s\n' /dev/sda3 /var/other.swap; }; swap_file)
[[ $out == "setup-server: unchanged swap: the server has its own (/dev/sda3 /var/other.swap)" ]] || fail "swap_file with a swap of its own: $out"
# shellcheck disable=SC2317,SC2329 # swap_file calls the swapon
if out=$(swapon() { :; }; df() { printf '%s\n' Avail 3000; }; SWAP_MB=2048 swap_file 2>&1); then fail "swap_file went on without the free disk"; fi
[[ $out == "setup-server: not enough free disk for a swap file of 2048 MB and 1024 MB left over: 3000 MB free (set SWAP_MB lower, or 0 for none)" ]] || fail "swap_file without the free disk: $out"
[[ ! -e $SWAP_FILE ]] || fail "swap_file wrote $SWAP_FILE without the free disk"

# Docker writes into each log line the very labels the configuration reads.
docker_labels=$(grep -o '"labels": "[^"]*"' "$here/setup-server.sh" | cut -d'"' -f4 | tr , '\n' | sort)
alloy_labels=$(grep -o 'com\.docker\.compose\.[a-z]*' "$here/setup-server.alloy" | sort -u)
[[ -n $docker_labels && $docker_labels == "$alloy_labels" ]] || fail "daemon.json logs labels '$docker_labels', Alloy reads '$alloy_labels'"

# The filter.
fail2ban_filter >"$work/filter.conf"
expect() {
  local file=$1 matched=$2 addresses=$3 lines out found
  lines=$(wc -l <"$here/$file")
  out=$(fail2ban-regex -v "$here/$file" "$work/filter.conf")
  found=$(sed -n 's/^|  *\([0-9a-f:.][0-9a-f:.]*\)  [A-Z][a-z][a-z] .*/\1/p' <<<"$out" | LC_ALL=C sort | uniq -c | awk '{printf "%s=%s ", $2, $1}')
  # Every line's time must be read too: fail2ban counts a failure only within findtime.
  if ! grep -q "^Lines: $lines lines, 0 ignored, $matched matched," <<<"$out" ||
    ! grep -qF "[$lines] \"ts\":{EPOCH}" <<<"$out" || [[ $found != "$addresses" ]]; then
    echo "selftest: FAIL, $file: expected $matched of its $lines lines to match, the time of each, and the addresses '$addresses', not '$found'" >&2
    fail2ban-regex --print-all-matched --print-all-missed "$here/$file" "$work/filter.conf" >&2
    exit 1
  fi
}
expect setup-server.test-failed-logins.jsonl "$(wc -l <"$here/setup-server.test-failed-logins.jsonl")" "127.0.0.1=21 ::1=1 "
expect setup-server.test-other-requests.jsonl 0 ""
if grep -q 'Tok3nSecret127' "$here"/setup-server.test-*.jsonl; then fail "an invitation token is in the access log"; fi

# fail2ban loads the filter and the jail (with the log at a path of this test).
cp -r /etc/fail2ban "$work/fail2ban"
cp "$work/filter.conf" "$work/fail2ban/filter.d/holiday-planner-login.conf"
fail2ban_jail planner.example.nl | sed "s|^logpath = .*|logpath = $work/access.log|" >"$work/fail2ban/jail.d/holiday-planner.local"
touch "$work/access.log"
fail2ban-client -c "$work/fail2ban" --test >"$work/out" 2>&1 || { cat "$work/out" >&2; fail "fail2ban does not accept the filter and the jail"; }

echo "selftest: setup-server's input check, put, site block, key check, Alloy's keys check and labels, swap checks and fail2ban filter and jail are right"
