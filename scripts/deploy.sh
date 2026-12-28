#!/bin/bash
# The server's half of the deploy button (NFR-28): one look at the tag `production` on ghcr.io and,
# when the button was used since the last look, the update of the app. setup-server.sh installs it
# with a systemd timer that runs it every 5 minutes, as root. See Deploy in the README.
#   journalctl -u holiday-planner-deploy     each update, and why one failed
# The button (tag-production.sh) ends by pushing web:production-request, an image labelled with its
# run. That label is what "used again" goes by, also for a version that is tagged already.
# The update: pull, backup, IMAGE_TAG in .env, `up`, wait for the app to be healthy. A version that
# failed is not tried again until the button is used; it never goes back by itself, as the new version
# may have changed the database.
# Its own check: bash scripts/deploy.test.sh
set -euo pipefail

app_dir=${APP_DIR:-/opt/holiday-planner}
state_dir=${STATE_DIR:-/var/lib/holiday-planner-deploy}
health_seconds=${HEALTH_SECONDS:-120}
# "<request> started|done|failed": the last use of the button that was handled.
state=$state_dir/handled
commit_label=org.opencontainers.image.revision
heartbeat_url=
# The shell's would win from .env.
unset IMAGE_TAG IMAGE_PREFIX

say() { echo "deploy: $*"; }

# Tells the healthchecks.io check how it went: $1 is empty or /fail. The address is the check's
# secret: it goes to curl over stdin, and curl's own messages stay out of the log.
report() {
  [[ -n $heartbeat_url ]] || return 0
  curl -fs -m 10 --retry 2 -o /dev/null --config - <<<"url = \"$heartbeat_url$1\"" ||
    say "could not report to DEPLOY_HEARTBEAT_URL (curl ended with $?)"
}

fail() {
  say "FAILED: $*"
  report /fail
  exit 1
}

# The value of $1 in .env, as Compose reads it.
setting() { sed -n "s/^$1=//p" <<<"$settings" | tail -n 1; }

# Sets `value` to label $2 of image $1 in the registry; without the image or a connection it fails,
# with the reason in `reason`.
read_label() {
  value=$(docker buildx imagetools inspect --format "{{index .Image.Config.Labels \"$2\"}}" "$1" 2>"$state_dir/errors") && return
  reason=$(tail -n 1 "$state_dir/errors")
  return 1
}

# Whether the app answers healthy and both its containers run version $1.
healthy() {
  local address versions
  address=$(docker compose port web 3000) || return 1
  [[ $(curl -fs -m 5 "http://$address/api/health") == ok ]] || return 1
  # shellcheck disable=SC2046 # two container ids
  versions=$(docker inspect --format "{{index .Config.Labels \"$commit_label\"}}" $(docker compose ps -q web api)) || return 1
  [[ $versions == "$1"$'\n'"$1" ]]
}

# Ends a failed update: this use of the button is handled, so it is not tried again.
stop() {
  echo "$request failed" >"$state"
  fail "$*"
}

update() {
  local old=$1 new=$2 app update deadline
  echo "$request started" >"$state"
  [[ $new =~ ^[0-9a-f]{40}$ ]] || stop "the images tagged production do not name the commit they are built from; the app still runs $old"
  grep -q '^IMAGE_TAG=' .env || stop ".env has no line IMAGE_TAG="
  update="the update from $old to $new"
  say "updating from $old to $new"

  IMAGE_TAG=$new docker compose pull --policy always --quiet web api || stop "$update: the pull failed; the app still runs the old version"
  for app in web api; do
    [[ $(docker image inspect --format "{{index .Config.Labels \"$commit_label\"}}" "$images-$app:$new") == "$new" ]] ||
      stop "$update: the pull gave no $app image of that version; the app still runs the old version"
  done
  docker compose exec -T backup sh /backup.sh now </dev/null || stop "$update: the backup failed; the app still runs the old version"

  # GNU sed replaces the file in one step, and keeps its owner and permissions.
  sed -i --follow-symlinks "s/^IMAGE_TAG=.*/IMAGE_TAG=$new/" .env || stop "$update: IMAGE_TAG in .env could not be set"
  docker compose up -d --no-build || stop "$update: docker compose up failed; see docker compose ps and logs"
  deadline=$((SECONDS + health_seconds))
  until healthy "$new"; do
    ((SECONDS < deadline)) || stop "$update: not healthy within $health_seconds seconds; left as it is, see docker compose ps and logs"
    sleep 1
  done
  echo "$request done" >"$state"
  say "$new is live (before: $old)"
}

main() {
  local web handled="" result=""
  mkdir -p "$state_dir"
  exec 9>"$state_dir/lock"
  flock -n 9 || { say "another update is still running"; return; }
  cd "$app_dir"

  # Compose's own message can quote a line of .env, so it stays out of the log.
  settings=$(docker compose config --environment 2>/dev/null) ||
    fail "Compose cannot read .env or docker-compose.yml in $app_dir: docker compose config --quiet says why"
  # Nothing that could end the quoted address in curl's configuration.
  [[ $(setting DEPLOY_HEARTBEAT_URL) =~ ^(https://[^[:space:]\"\\]+)?$ ]] ||
    fail "DEPLOY_HEARTBEAT_URL must be an https address, or empty"
  heartbeat_url=$(setting DEPLOY_HEARTBEAT_URL)
  images=$(setting IMAGE_PREFIX)
  # A registry's name or address first, as in ghcr.io/...
  [[ $images =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?/[a-z0-9._/-]+$ ]] ||
    fail "IMAGE_PREFIX in .env names no images in a registry (see Images from GitHub in the README)"

  [[ ! -f $state ]] || read -r handled result <"$state" || true
  if ! read_label "$images-web:production-request" request; then
    # Before the first use of the button there is nothing to do.
    [[ -z $handled && $reason == *": not found" ]] || fail "could not look at the tag production: $reason"
    report ""
    return
  fi
  request=$value
  [[ $request =~ ^[0-9]+-[0-9]+$ ]] || fail "the image tagged production-request does not say which use of the button it is"
  if [[ $request == "$handled" ]]; then
    [[ $result != started ]] ||
      stop "an update was stopped halfway (a restart of the server?): use the button again, or update by hand"
    report ""
    return
  fi

  read_label "$images-web:production" "$commit_label" || fail "could not look at web's tag production: $reason"
  web=$value
  read_label "$images-api:production" "$commit_label" || fail "could not look at api's tag production: $reason"
  if [[ $web == "$value" ]]; then
    update "$(setting IMAGE_TAG)" "$web"
  else
    say "web and api are not tagged production for the same version yet"
  fi
  report ""
}

# Read as a whole before it runs, so setup-server.sh can replace this file during an update.
main
exit
