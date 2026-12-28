#!/bin/bash
# Turns a fresh Ubuntu LTS server into a host for the app (NFR-25): a swap file (SWAP_MB, default
# 2048; 0 for none) when the server has no swap, automatic security updates, SSH
# with keys only, Docker with a limit on container logs, Caddy as the HTTPS proxy with one file
# per site, fail2ban on the app's logins, the deploy button's timer (NFR-28) when deploy.sh is next to
# this script, and Grafana Alloy when the Grafana Cloud keys are on the server (NFR-31). As root, once over SSH or as the server's cloud-init user
# data (see "Deploy" in the README):
#   bash setup-server.sh <domain> <web port>      e.g. bash setup-server.sh planner.example.nl 3710
#   SWAP_MB=1024 bash setup-server.sh ...         another size of swap file
# Running it again does no harm and finishes a run that stopped halfway: a file is written only
# when its content differs, ssh and Caddy are reloaded and fail2ban and Alloy restarted on every run, a
# rerun never upgrades Docker, and Docker is restarted only by the run that writes its settings
# (a run that died between the two leaves that restart to you). Without systemd (a container) it touches no
# service and says so. Docker, Caddy and Alloy come from their own apt repositories, signed by
# their own keys. Tested with Ubuntu 24.04, Caddy 2.11 and fail2ban 1.0.2; see "Deploy" in the README.
set -euo pipefail

# fail2ban: this many failed logins from one address within findtime block it for bantime.
MAX_RETRY=5
FIND_TIME=10m
BAN_TIME=1h

# Grafana Cloud's keys, root's only; without this file Alloy is skipped. Alloy's configuration is
# setup-server.alloy next to this script.
ALLOY_KEYS=/etc/grafana-cloud.env
ALLOY_CONFIG=${ALLOY_CONFIG:-$(dirname "${BASH_SOURCE[0]}")/setup-server.alloy}

# The server's half of the deploy button, next to this script; without it that part is skipped.
DEPLOY_SCRIPT=${DEPLOY_SCRIPT:-$(dirname "${BASH_SOURCE[0]}")/deploy.sh}
DEPLOY_UNIT=holiday-planner-deploy

# A swap file of this many MB (0: none) on a server without swap, for short peaks of memory.
SWAP_MB=${SWAP_MB:-2048}
SWAP_FILE=/swapfile

die() { echo "setup-server: $*" >&2; exit 1; }
say() { echo "setup-server: $*"; }

# Writes stdin to file $1 with mode $2 only when the content differs; `changed` says whether it did.
# Never feed it through a pipe: there it would run in a subshell and its `changed` would be lost,
# so it stops the script instead.
changed=0
put() {
  local path=$1 mode=$2 new
  ((BASH_SUBSHELL == 0)) || die "put $path ran in a subshell (a pipe?), so its result would be lost"
  new=$(cat)
  if [[ -f $path && $(cat "$path") == "$new" ]]; then
    changed=0
    say "unchanged $path"
    return
  fi
  mkdir -p "$(dirname "$path")"
  # Renamed into place: a deploy.sh that is running reads on in the old file. No reader takes a *.new file.
  printf '%s\n' "$new" >"$path.new"
  chmod "$mode" "$path.new"
  mv "$path.new" "$path"
  changed=1
  say "wrote $path"
}

# Starts, reloads or restarts a service; in a container without systemd it only says what it skipped.
systemd_do() {
  if [[ -d /run/systemd/system ]]; then
    systemctl "$@"
  else
    say "skipped (no systemd): systemctl $*"
  fi
}

# Updates the package lists. At first boot cloud-init or the daily apt run may hold apt's locks
# for a while: it tries again. Without an argument it updates every source and goes on after a
# failure, so a broken repository of someone else's, or one of ours whose key rotated, cannot stop
# a rerun before the repair below. With a source file of ours it updates that one alone, strictly:
# a download that failed is an error too (Error-Mode=any), and the script stops.
apt_update() {
  local source=${1:-} try options=()
  [[ -z $source ]] || options=(-o "Dir::Etc::sourcelist=$source" -o Dir::Etc::sourceparts=- \
    -o APT::Get::List-Cleanup=0 -o APT::Update::Error-Mode=any)
  for try in {1..30}; do
    apt-get update -q -o DPkg::Lock::Timeout=600 "${options[@]}" && return
    say "apt-get update ${source:-of every source} failed (try $try of 30), again in 10 seconds"
    sleep 10
  done
  [[ -z $source ]] || die "apt-get update of $source kept failing"
  say "WARNING: apt-get update kept failing; going on, the updates of Docker's, Caddy's and Alloy's sources check those"
}

apt_install() {
  # Keeps a changed config file of ours when a package brings a new one.
  apt-get install -y -q -o DPkg::Lock::Timeout=600 \
    -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
}

check_input() {
  local domain=$1 port=$2
  # Lower-case letters, digits, hyphens and at least one dot: nothing else reaches the Caddyfile.
  [[ $domain =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
    die "the domain must be a name like planner.example.nl, not '$domain'"
  [[ $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ]] ||
    die "the web port must be a number from 1 to 65535 (WEB_PORT in .env without the address), not '$port'"
}

# On a small server a peak (the first image pull, a backup's database dump) can run out of memory,
# and the kernel then kills a container: a swap file gives it room. A server with a swap of its own
# keeps it as it is; the script's own file, already on, only gets its fstab line and swappiness.
swap_file() {
  local active free
  [[ $SWAP_MB =~ ^(0|[1-9][0-9]{0,5})$ ]] || die "SWAP_MB must be the swap file's size in MB (0 for none), not '$SWAP_MB'"
  if ((SWAP_MB == 0)); then
    say "skipped swap: SWAP_MB=0"
    return
  fi
  active=$(swapon --show=NAME --noheadings)
  if [[ -n $active && $active != "$SWAP_FILE" ]]; then
    say "unchanged swap: the server has its own (${active//$'\n'/ })"
    return
  fi
  if [[ -z $active ]]; then
    # 1 GB stays free for the app. A file of a run that stopped halfway is replaced, so it counts as free.
    free=$(($(df -m --output=avail "$(dirname "$SWAP_FILE")" | tail -1) + $(stat -c %s "$SWAP_FILE" 2>/dev/null || echo 0) / 1048576))
    ((free >= SWAP_MB + 1024)) ||
      die "not enough free disk for a swap file of $SWAP_MB MB and 1024 MB left over: $free MB free (set SWAP_MB lower, or 0 for none)"
    rm -f "$SWAP_FILE"
    install -m 600 /dev/null "$SWAP_FILE"
    fallocate -l "${SWAP_MB}M" "$SWAP_FILE"
    mkswap "$SWAP_FILE" >/dev/null
    swapon "$SWAP_FILE"
    say "created swap $SWAP_FILE of $SWAP_MB MB"
  else
    say "unchanged swap $SWAP_FILE"
  fi
  if ! grep -qs "^${SWAP_FILE}[[:space:]]" /etc/fstab; then
    # A last line without its newline would otherwise run into ours.
    if [[ -s /etc/fstab && -n $(tail -c 1 /etc/fstab) ]]; then echo >>/etc/fstab; fi
    echo "$SWAP_FILE none swap sw 0 0" >>/etc/fstab
    say "wrote /etc/fstab"
  fi
  # Swap for peaks only: the kernel moves little there while memory is free.
  put /etc/sysctl.d/60-swappiness.conf 644 <<<'vm.swappiness = 10'
  if ((changed)); then systemd_do restart systemd-sysctl; fi
}

auto_updates() {
  apt_install unattended-upgrades
  # Ubuntu's own unattended-upgrades settings install the security updates; this switches it on.
  put /etc/apt/apt.conf.d/20auto-upgrades 644 <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  # Caddy faces the internet: its updates too. Docker's not: an update restarts every container,
  # so it is done by hand with a backup first (see the README). A release whose default Caddyfile
  # changed keeps ours, instead of stopping the updates at dpkg's question.
  put /etc/apt/apt.conf.d/52caddy-upgrades 644 <<'EOF'
Unattended-Upgrade::Origins-Pattern { "origin=cloudsmith/caddy/stable,codename=any-version"; };
Dpkg::Options { "--force-confdef"; "--force-confold"; };
EOF
}

# Whether authorized_keys file $1 holds a key to log in with: a key line without a forced command
# (command="...", such as the backup pull's, runs that one command and is no login).
has_login_key() {
  # sshd reads option names in any case.
  grep -qP '^(?![^#]*(?i:command)=)[^#]*(ssh-(ed25519|rsa|dss)|ecdsa-sha2-|sk-)' "$1" 2>/dev/null
}

# SSH with keys only, but never before the account that logs in (root, or the one that ran sudo)
# has a key: otherwise password logins stay on, and the script ends with an error that says so.
ssh_keys_only() {
  local user=${SUDO_USER:-root} home
  # An account that does not exist has no key either.
  home=$(getent passwd "$user" | cut -d: -f6 || true)
  if [[ -z $home ]] || ! has_login_key "$home/.ssh/authorized_keys"; then
    say "WARNING: $user has no key in $home/.ssh/authorized_keys, so password logins stay on." \
      "Add a key and run this script again."
    ssh_left_open=1
    return
  fi
  # sshd takes the first value it reads, and reads this file before cloud-init's 50-cloud-init.conf.
  put /etc/ssh/sshd_config.d/10-keys-only.conf 644 <<'EOF'
# Written by setup-server.sh: log in with a key only.
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
  mkdir -p /run/sshd
  if ! sshd -t; then
    rm -f /etc/ssh/sshd_config.d/10-keys-only.conf
    die "sshd does not accept its configuration; password logins are left as they were"
  fi
  [[ $(sshd -T | grep -i '^passwordauthentication ') == "passwordauthentication no" ]] ||
    die "another file under /etc/ssh still allows password logins"
  systemd_do try-reload-or-restart ssh
}

# A repository's signing key, written only when it downloaded whole: a failed download leaves
# the key that was there.
apt_key() {
  local path=$1 url=$2 key
  key=$(curl -1fsSL "$url") || die "could not download the signing key $url"
  [[ $key == "-----BEGIN PGP PUBLIC KEY BLOCK-----"*"-----END PGP PUBLIC KEY BLOCK-----" ]] ||
    die "$url did not give a whole signing key"
  install -m 0755 -d "$(dirname "$path")"
  put "$path" 644 <<<"$key"
}

# Docker's and Caddy's keys, both before the first update of their sources: a rotated key heals.
signing_keys() {
  apt_key /etc/apt/keyrings/docker.asc https://download.docker.com/linux/ubuntu/gpg
  # Caddy's kept armoured, as Docker's.
  apt_key /etc/apt/keyrings/caddy-stable.asc https://dl.cloudsmith.io/public/caddy/stable/gpg.key
}

docker_engine() {
  # Every container's log is kept at most 3 files of 10 MB, each line with its compose project and
  # service (for Alloy); set before Docker starts the first time.
  put /etc/docker/daemon.json 644 <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3", "labels": "com.docker.compose.project,com.docker.compose.service" }
}
EOF
  local restart=$changed
  # shellcheck source=/dev/null
  put /etc/apt/sources.list.d/docker.sources 644 <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt_update /etc/apt/sources.list.d/docker.sources
  # --no-upgrade: a rerun leaves an installed Docker as it is; its update restarts every container,
  # so it is done by hand with a backup first.
  apt_install --no-upgrade docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  dockerd --validate --config-file /etc/docker/daemon.json
  if ((restart)); then systemd_do restart docker; fi
}

caddy_site() {
  local domain=$1 port=$2
  cat <<EOF
# Written by setup-server.sh for the holiday planner. Another app gets a file of its own here.
$domain {
	reverse_proxy 127.0.0.1:$port {
		# The API's own address stays inside. Not removed: what goes here is what the log below gets,
		# and fail2ban finds a failed login by this header's path.
		header_down X-Middleware-Rewrite "^[a-z]+://[^/?]*" "app://"
	}
	# Browsers come back over HTTPS only. The app's other security headers come from the app itself.
	header {
		Strict-Transport-Security "max-age=31536000"
		-X-Powered-By
	}
	log {
		output file /var/log/caddy/$domain.access.log
		# An invitation's token alone lets anyone join its trip: it is not logged.
		format filter {
			request>uri regexp (/invites?/)[^/?]+ \${1}REDACTED
			request>headers>Referer delete
			request>headers>Next-Url delete
			request>headers>Next-Router-State-Tree delete
			resp_headers>Location regexp (/invites?/)[^/?]+ \${1}REDACTED
			resp_headers>Refresh regexp (/invites?/)[^/?]+ \${1}REDACTED
			resp_headers>X-Middleware-Rewrite regexp (/invites?/)[^/?]+ \${1}REDACTED
			wrap json
		}
	}
}
EOF
}

caddy_proxy() {
  local domain=$1 port=$2
  # The repository of Caddy's install page, with its key (signing_keys).
  put /etc/apt/sources.list.d/caddy-stable.list 644 <<'EOF'
deb [signed-by=/etc/apt/keyrings/caddy-stable.asc] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main
EOF
  apt_update /etc/apt/sources.list.d/caddy-stable.list
  apt_install caddy
  put /etc/caddy/Caddyfile 644 <<'EOF'
# Written by setup-server.sh. Every site is a file of its own in /etc/caddy/sites: add or change
# a site there, then `systemctl reload caddy`.
import /etc/caddy/sites/*.caddy
EOF
  put "/etc/caddy/sites/$domain.caddy" 644 < <(caddy_site "$domain" "$port")
  # fail2ban needs the log to exist before Caddy's first request.
  install -d -o caddy -g caddy -m 0750 /var/log/caddy
  [[ -f /var/log/caddy/$domain.access.log ]] ||
    install -o caddy -g caddy -m 0600 /dev/null "/var/log/caddy/$domain.access.log"
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  systemd_do reload-or-restart caddy
}

# A failed login is a POST answered 401 (wrong name or password) or 429 (locked; see
# LOGIN_MAX_ATTEMPTS) that the web app forwarded to the API's /auth/login. That is what the app
# did, whatever path the visitor typed (/api/auth/./login is the login too): the response header
# X-Middleware-Rewrite names it, among the response headers, which the app alone sets: the API's
# address (app:// since caddy_site masks it; a site block of before still logs the address, and
# both match), then exactly /auth/login, then the end or a query (the e2e test in auth.spec.ts checks
# that the web app still sends it). The address is the connection's (remote_ip), not a header
# the visitor sets. JSON escapes a quote inside a value, so a value cannot pose as a key.
fail2ban_filter() {
  cat <<'EOF'
# Written by setup-server.sh: failed logins of the holiday planner in Caddy's JSON access log.
[Definition]
failregex = ^\{.*"request":\{"remote_ip":"<ADDR>",(?=.*"method":"POST",)(?=.*"status":(?:401|429),)(?=.*"resp_headers":\{.*"X-Middleware-Rewrite":\["[a-z]+://[^/"\\?]*/auth/login(?:\?(?:[^"\\]|\\.)*)?"\])
datepattern = "ts":{EPOCH}
EOF
}

fail2ban_jail() {
  local domain=$1
  cat <<EOF
# Written by setup-server.sh: blocks an address that fails to log in $MAX_RETRY times in $FIND_TIME, for $BAN_TIME,
# on the web ports only (HTTP/3 is UDP).
[holiday-planner-login]
enabled = true
filter = holiday-planner-login
backend = auto
logpath = /var/log/caddy/$domain.access.log
maxretry = $MAX_RETRY
findtime = $FIND_TIME
bantime = $BAN_TIME
action = %(banaction)s[name=%(__name__)s-tcp, port="http,https", protocol="tcp"]
         %(banaction)s[name=%(__name__)s-udp, port="https", protocol="udp"]
EOF
}

fail2ban_logins() {
  local domain=$1
  apt_install fail2ban
  put /etc/fail2ban/filter.d/holiday-planner-login.conf 644 < <(fail2ban_filter)
  put /etc/fail2ban/jail.d/holiday-planner.local 644 < <(fail2ban_jail "$domain")
  fail2ban-client --test >/dev/null
  systemd_do enable fail2ban
  # A restart, not a reload: right after the package started it, the server may not listen yet
  # for a reload. The bans survive it (fail2ban keeps them in its database).
  systemd_do restart fail2ban
}

# A timer that looks every 5 minutes whether the deploy button was used, and then updates the app.
# As root: Docker, the registry login and .env are root's. Until the app's .env is there it does nothing.
deploy_button() {
  if [[ ! -f $DEPLOY_SCRIPT ]]; then
    say "skipped the deploy button: no $DEPLOY_SCRIPT (see Deploy in the README)"
    return
  fi
  put "/usr/local/sbin/$DEPLOY_UNIT" 755 <"$DEPLOY_SCRIPT"
  # HOME: Docker finds the registry login there, and systemd sets none for a system service.
  put "/etc/systemd/system/$DEPLOY_UNIT.service" 644 <<EOF
# Written by setup-server.sh.
[Unit]
Description=Look whether the deploy button was used, and update the holiday planner
Wants=network-online.target
After=network-online.target docker.service
ConditionPathExists=/opt/holiday-planner/.env

[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/usr/local/sbin/$DEPLOY_UNIT
TimeoutStartSec=30min
EOF
  put "/etc/systemd/system/$DEPLOY_UNIT.timer" 644 <<EOF
# Written by setup-server.sh.
[Unit]
Description=The holiday planner's deploy button, every 5 minutes

[Timer]
OnCalendar=*:0/5

[Install]
WantedBy=timers.target
EOF
  systemd_do daemon-reload
  systemd_do enable "$DEPLOY_UNIT.timer"
  systemd_do restart "$DEPLOY_UNIT.timer"
}

# The owner of the backups: the server's admin only, or no account.
backup_reader() {
  say "uid 1000, which can read the backups: $(getent passwd 1000 | cut -d: -f1 || echo 'no account')"
}

# Grafana Alloy sends the app's container logs, Caddy's access logs and the server's figures to Grafana Cloud (NFR-31),
# only when the keys file is there. Updated by hand, like Docker (see the README).
monitoring() {
  local name
  if [[ ! -f $ALLOY_KEYS ]]; then
    say "skipped Grafana Alloy: no $ALLOY_KEYS (see Monitoring in the README)"
    return
  fi
  # Root's only first, so a check below that fails does not leave the keys readable.
  chown root:root "$ALLOY_KEYS"
  chmod 600 "$ALLOY_KEYS"
  [[ -f $ALLOY_CONFIG ]] || die "$ALLOY_KEYS is there, but not Alloy's configuration $ALLOY_CONFIG"
  for name in GCLOUD_HOSTED_METRICS_URL GCLOUD_HOSTED_METRICS_ID GCLOUD_HOSTED_LOGS_URL GCLOUD_HOSTED_LOGS_ID GCLOUD_RW_API_KEY; do
    grep -q "^$name=." "$ALLOY_KEYS" || die "$ALLOY_KEYS has no value for $name"
  done
  # The repository of Alloy's install page, with its key.
  apt_key /etc/apt/keyrings/grafana.asc https://apt.grafana.com/gpg-full.key
  put /etc/apt/sources.list.d/grafana.list 644 <<'EOF'
deb [signed-by=/etc/apt/keyrings/grafana.asc] https://apt.grafana.com stable main
EOF
  apt_update /etc/apt/sources.list.d/grafana.list
  # --no-upgrade: a rerun leaves an installed Alloy as it is.
  apt_install --no-upgrade alloy
  alloy validate "$ALLOY_CONFIG"
  put /etc/alloy/config.alloy 644 <"$ALLOY_CONFIG"
  # systemd reads the keys as root, so the alloy user needs no access to the file. Alloy reads
  # Docker's json-file logs (root's) and Caddy's access logs (caddy's, 0600) with read access to files only, not with the Docker socket,
  # which would make it root; homes, the app's folder (.env, backups) and Docker's volumes (the
  # database) stay out of its reach.
  put /etc/systemd/system/alloy.service.d/holiday-planner.conf 644 <<EOF
# Written by setup-server.sh.
[Service]
EnvironmentFile=$ALLOY_KEYS
AmbientCapabilities=CAP_DAC_READ_SEARCH
ProtectHome=yes
InaccessiblePaths=-/opt -/var/lib/docker/volumes
EOF
  systemd_do daemon-reload
  systemd_do enable alloy
  # Every run, like fail2ban: a changed key in the keys file is read only at a start.
  systemd_do restart alloy
}

main() {
  [[ $# == 2 ]] || die "usage: bash setup-server.sh <domain> <web port>"
  check_input "$1" "$2"
  [[ $(id -u) == 0 ]] || die "run it as root"
  grep -qx 'ID=ubuntu' /etc/os-release || die "this is for Ubuntu LTS"
  export DEBIAN_FRONTEND=noninteractive
  # Lists services that need a restart after an update instead of restarting or asking.
  export NEEDRESTART_MODE=l
  ssh_left_open=0

  # First: the installs below are a peak too.
  swap_file
  apt_update
  # rsync: the nightly fetch of the backups runs its rrsync.
  apt_install ca-certificates curl rsync
  auto_updates
  ssh_keys_only
  signing_keys
  docker_engine
  caddy_proxy "$1" "$2"
  fail2ban_logins "$1"
  backup_reader
  deploy_button
  monitoring

  if ((ssh_left_open)); then die "done, but password logins are still on: see the WARNING above"; fi
  say "done: https://$1 forwards to 127.0.0.1:$2"
}

# Sourced (by the self-check), it only defines the functions.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
