#!/bin/bash
# Self-check of deploy.sh with a stand-in `docker` (registry, images and containers are files) and
# `curl`, on an app folder of its own: bash scripts/deploy.test.sh
# Without flock (a Mac) it runs itself in a throw-away ubuntu:24.04 container.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
here=$repo/scripts
if ! command -v flock >/dev/null; then
  exec docker run --rm --name "holiday-planner-test-deploy-$$" -v "$repo:/repo:ro" ubuntu:24.04 bash /repo/scripts/deploy.test.sh
fi

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
fail() { echo "selftest: FAIL, $case: $*" >&2; echo "--- output" >&2; cat "$work/out" >&2; echo "--- calls" >&2; cat "$work/calls" >&2; exit 1; }
export PATH=$root/bin:$PATH

# The names of the labels come from what writes them, not from deploy.sh: the button's request and
# the two images. The stand-in docker answers only to these, so the two sides cannot drift apart.
REQUEST_LABEL=$(sed -n 's/.*--push --label "\([^=]*\)=.*/\1/p' "$here/tag-production.sh")
# shellcheck disable=SC2016 # the Dockerfile's own $APP_VERSION
COMMIT_LABEL=$(sed -n 's/^LABEL \(.*\)=\$APP_VERSION$/\1/p' "$repo/web/Dockerfile" "$repo/api/Dockerfile" | sort -u)
[[ $REQUEST_LABEL =~ ^[a-z.]+$ && $COMMIT_LABEL =~ ^[a-z.]+$ ]] ||
  { echo "selftest: FAIL, no single label name: '$REQUEST_LABEL' in tag-production.sh, '$COMMIT_LABEL' in the Dockerfiles" >&2; exit 1; }
export REQUEST_LABEL COMMIT_LABEL

mkdir "$root/bin"
cat >"$root/bin/docker" <<'EOF2'
#!/bin/bash
# $WORK/tags: the registry, a file per <app>_<tag>. $WORK/images: the pulled ones. $WORK/running: the
# version the containers run. A file $WORK/fail-<step> makes that step fail.
step() { echo "$1" >>"$WORK/calls"; [[ ! -e $WORK/fail-$1 ]] || { echo "ERROR: invented failure of $1" >&2; exit 1; }; }
ref() { local r=${1#registry.example.test/robin/trips-}; [[ $r != "$1" ]] || { echo "stand-in docker: image $1" >&2; exit 2; }; echo "${r/:/_}"; }
wants() { [[ $1 == "$2" ]] || { echo "stand-in docker: asked for $1, not $2" >&2; exit 2; }; }
case "$*" in
  "compose config --environment")
    [[ ! -e $WORK/bad-env ]] || { echo "failed to read .env: unexpected character near \"$(grep PASSWORD .env)\"" >&2; exit 1; }
    grep -v '^#' .env ;;
  "buildx imagetools inspect --format "*)
    [[ ! -e $WORK/fail-look ]] || { echo "ERROR: failed to authorize: 401 Unauthorized" >&2; exit 1; }
    label=$COMMIT_LABEL
    [[ ${@: -1} != *:production-request ]] || label=$REQUEST_LABEL
    wants "$5" "{{index .Image.Config.Labels \"$label\"}}"
    file=$WORK/tags/$(ref "${@: -1}")
    [[ -e $file ]] || { echo "ERROR: ${*: -1}: not found" >&2; exit 1; }
    cat "$file" ;;
  "compose pull --policy always --quiet web api")
    step pull
    [[ -e $WORK/pull-nothing ]] || touch "$WORK/images/web_$IMAGE_TAG" "$WORK/images/api_$IMAGE_TAG" ;;
  "image inspect --format "*)
    wants "$4" "{{index .Config.Labels \"$COMMIT_LABEL\"}}"
    image=$(ref "${@: -1}")
    [[ -e $WORK/images/$image ]] || { echo "Error: No such image" >&2; exit 1; }
    echo "${image#*_}" ;;
  "compose exec -T backup sh /backup.sh now")
    grep -q "^IMAGE_TAG=$(<"$WORK/running")" .env || { echo "stand-in docker: .env changed before the backup" >&2; exit 2; }
    step backup ;;
  "compose up -d --no-build") step up; sed -n 's/^IMAGE_TAG=//p' .env >"$WORK/running" ;;
  "compose port web 3000") echo 127.0.0.1:3710 ;;
  "compose ps -q web api") echo web-id; echo api-id ;;
  "inspect --format "*" web-id api-id")
    wants "$3" "{{index .Config.Labels \"$COMMIT_LABEL\"}}"
    if [[ -e $WORK/still-old ]]; then echo old; echo old; else cat "$WORK/running" "$WORK/running"; fi ;;
  *) echo "stand-in docker: unexpected call: $*" >&2; exit 2 ;;
esac
EOF2
cat >"$root/bin/curl" <<'EOF2'
#!/bin/bash
# The app's health, or a ping: its address comes over stdin, so it is in no process list.
case "$*" in
  *" http://127.0.0.1:3710/api/health") [[ ! -e $WORK/unhealthy ]] || exit 22; echo -n ok ;;
  *"--config -") sed -n 's/^url = "\(.*\)"$/\1/p' >>"$WORK/pings"; [[ ! -e $WORK/fail-ping ]] || exit 28 ;;
  *) echo "stand-in curl: unexpected call: $*" >&2; exit 2 ;;
esac
EOF2
chmod +x "$root/bin/docker" "$root/bin/curl"

old=$(printf 'a%.0s' {1..40}) new=$(printf 'b%.0s' {1..40}) newer=$(printf 'c%.0s' {1..40})
heartbeat=https://heartbeat.example.test/s3cret-ping
button() { # request number, web's commit, api's commit (web's when left out)
  echo "$1-1" >"$work/tags/web_production-request"
  echo "$2" >"$work/tags/web_production"
  echo "${3:-$2}" >"$work/tags/api_production"
}
begin() { # a server of its own that runs $old, and a button pressed once for $new
  case=$1
  work=$(mktemp -d "$root/case.XXXXXX")
  export WORK=$work
  mkdir "$work"/{app,tags,images}
  printf '%s\n' '# a comment' 'POSTGRES_PASSWORD=s3cret&\1/pass' "IMAGE_PREFIX=registry.example.test/robin/trips" \
    "IMAGE_TAG=$old" "DEPLOY_HEARTBEAT_URL=$heartbeat" 'LAST=1' >"$work/app/.env"
  chmod 600 "$work/app/.env"
  cp "$work/app/.env" "$work/env-before"
  echo "$old" >"$work/running"
  button 1 "$new"
}
look() { # one turn of the timer; $1: the exit code it must have
  : >"$work/calls"; : >"$work/pings"
  local code=0
  APP_DIR=$work/app STATE_DIR=$work/state HEALTH_SECONDS=1 bash "$here/deploy.sh" >"$work/out" 2>&1 || code=$?
  [[ $code == "$1" ]] || fail "exit code $code, not $1"
  if grep -q s3cret "$work/out"; then fail "a secret reached the log"; fi
}
calls() { [[ $(paste -sd ' ' "$work/calls") == "$1" ]] || fail "the steps were not '$1'"; }
pinged() { [[ $(paste -sd ' ' "$work/pings") == "$1" ]] || fail "the pings were not '$1' but '$(paste -sd ' ' "$work/pings")'"; }
logged() { grep -qF "$1" "$work/out" || fail "no line with '$1'"; }
untouched() {
  [[ $(<"$work/running") == "$old" ]] || fail "the app changed"
  cmp -s "$work/env-before" "$work/app/.env" || fail ".env changed"
}
quiet() { look 0; calls ""; pinged "$heartbeat"; [[ ! -s $work/out ]] || fail "it logged something"; }

begin "the tag moved"
look 0
calls "pull backup up"
pinged "$heartbeat"
logged "updating from $old to $new"
logged "$new is live (before: $old)"
[[ $(<"$work/running") == "$new" ]] || fail "the app does not run the new version"
sed "s/^IMAGE_TAG=.*/IMAGE_TAG=$new/" "$work/env-before" | cmp -s - "$work/app/.env" || fail "more than IMAGE_TAG changed in .env"
[[ $(stat -c %a "$work/app/.env") == 600 ]] || fail ".env has other permissions"
case="the tag not moved since"
quiet
case="a version set by hand stays"
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$old/" "$work/app/.env" && echo "$old" >"$work/running"
quiet
[[ $(<"$work/running") == "$old" ]] || fail "it went back to the button's version"
case="until the button is used again, for the same version too"
button 2 "$new"
look 0
calls "pull backup up"

begin "the button was never used"
mv "$work/tags" "$work/no-tags"
quiet
untouched

begin "the button's tags are gone"
look 0
mv "$work/tags" "$work/no-tags"
look 1
pinged "$heartbeat/fail"

begin "web and api differ"
button 1 "$new" "$newer"
look 0
calls ""
pinged "$heartbeat"
untouched
case="and then agree"
button 1 "$newer"
look 0
[[ $(<"$work/running") == "$newer" ]] || fail "it did not update"

begin "the look fails"
touch "$work/fail-look"
look 1
calls ""
pinged "$heartbeat/fail"
logged "FAILED"
logged "401 Unauthorized"
untouched
case="and works again"
rm "$work/fail-look"
look 0
calls "pull backup up"

for step in pull backup; do
  begin "a failed $step"
  touch "$work/fail-$step"
  look 1
  if [[ $step == pull ]]; then calls "pull"; else calls "pull backup"; fi
  pinged "$heartbeat/fail"
  logged "FAILED"
  logged "from $old to $new"
  untouched
  case="a failed $step is not repeated"
  rm "$work/fail-$step"
  quiet
  untouched
  case="a failed $step, and the button again"
  button 2 "$new"
  look 0
  calls "pull backup up"
done

begin "a pull that succeeds without an image"
touch "$work/pull-nothing"
look 1
calls "pull"
pinged "$heartbeat/fail"
untouched

begin "not healthy"
touch "$work/unhealthy"
look 1
calls "pull backup up"
pinged "$heartbeat/fail"
logged "not healthy"
grep -qx "IMAGE_TAG=$new" "$work/app/.env" || fail "it went back by itself"
case="not healthy, not repeated"
quiet

begin "healthy, but still the old containers"
touch "$work/still-old"
look 1
logged "not healthy"

begin "a failed up"
touch "$work/fail-up"
look 1
pinged "$heartbeat/fail"
case="a failed up, not repeated"
quiet

for bad in "" main "${new:0:39}" "$new$new" "$new;id" "x/&$new"; do
  begin "the bad hash '$bad'"
  button 1 "$bad"
  look 1
  calls ""
  pinged "$heartbeat/fail"
  untouched
  quiet
done

for bad in "" "x y" "1" "2-1 done"; do
  begin "the bad request '$bad'"
  echo "$bad" >"$work/tags/web_production-request"
  look 1
  calls ""
  pinged "$heartbeat/fail"
  logged "does not say which use of the button it is"
  untouched
done

begin "stopped halfway by a restart of the server"
mkdir "$work/state" && echo "1-1 started" >"$work/state/handled"
look 1
calls ""
pinged "$heartbeat/fail"
logged "stopped halfway"
quiet

begin "another update is running"
mkdir "$work/state"
exec 8>"$work/state/lock" && flock 8
look 0
calls ""
pinged ""
exec 8>&-

begin "no address for the pings"
sed -i '/^DEPLOY_HEARTBEAT_URL/d' "$work/app/.env"
look 0
calls "pull backup up"
pinged ""

begin "a ping that fails"
touch "$work/fail-ping"
look 0
logged "could not report to DEPLOY_HEARTBEAT_URL"

begin "an address for the pings that is not https"
sed -i 's|^DEPLOY_HEARTBEAT_URL=.*|DEPLOY_HEARTBEAT_URL=http://s3cret.example.test|' "$work/app/.env"
look 1
calls ""
pinged ""
logged "DEPLOY_HEARTBEAT_URL must be an https address, or empty"

begin "an .env that Compose cannot read"
touch "$work/bad-env"
look 1
calls ""
logged "cannot read"

begin "images built on this machine"
sed -i 's/^IMAGE_PREFIX=.*/IMAGE_PREFIX=/' "$work/app/.env"
look 1
calls ""
logged "IMAGE_PREFIX"

begin "an .env without IMAGE_TAG"
sed -i '/^IMAGE_TAG/d' "$work/app/.env"
look 1
calls ""
pinged "$heartbeat/fail"
logged "IMAGE_TAG"

echo "selftest: deploy.sh updates once per press of the button, stops at a failure, and reports it"
