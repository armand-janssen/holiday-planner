#!/bin/bash
# Self-check of tag-production.sh with a git repository of its own and a stand-in `docker` whose
# registry is a folder: a file per image and tag, holding the commit the image names:
#   bash scripts/tag-production.test.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail() { echo "selftest: FAIL, $*" >&2; cat "$work/out" >&2; exit 1; }

# The label's name comes from the Dockerfiles, which write it.
# shellcheck disable=SC2016 # the Dockerfile's own $APP_VERSION
COMMIT_LABEL=$(sed -n 's/^LABEL \(.*\)=\$APP_VERSION$/\1/p' "$here/../web/Dockerfile" "$here/../api/Dockerfile" | sort -u)
[[ $COMMIT_LABEL =~ ^[a-z.]+$ ]] || { echo "selftest: FAIL, no single label name in the Dockerfiles: '$COMMIT_LABEL'" >&2; exit 1; }
export COMMIT_LABEL

mkdir "$work/bin" "$work/repo"
cat >"$work/bin/docker" <<'EOF2'
#!/bin/bash
# ghcr.io/robin/trips-web:tag is the file web_tag; "down" is a registry that does not answer.
name() { local ref=${1#ghcr.io/robin/trips-}; [[ $ref != "$1" ]] || { echo "stand-in docker: unexpected image $1" >&2; exit 2; }; echo "$REGISTRY/${ref/:/_}"; }
[[ ! -e $REGISTRY/down ]] || { echo "ERROR: failed to do request: connection refused" >&2; exit 1; }
case "$*" in
  "buildx imagetools inspect --format {{index .Image.Config.Labels \"$COMMIT_LABEL\"}} "*)
    file=$(name "${@: -1}")
    [[ -e $file ]] || { echo "ERROR: ${*: -1}: not found" >&2; exit 1; }
    cat "$file" ;;
  "buildx imagetools create --prefer-index=false -t "*) cp "$(name "$7")" "$(name "$6")" ;;
  "build "*"--push "*)
    [[ -e $REGISTRY/web_production && $(<"$REGISTRY/web_production") == "$(<"$REGISTRY/api_production")" ]] ||
      { echo "stand-in docker: the request came before both tags" >&2; exit 2; }
    [[ "$*" == *"-t ghcr.io/robin/trips-web:production-request "* && "$*" =~ --label\ request=([0-9-]+) ]] || exit 2
    echo "${BASH_REMATCH[1]}" >"$REGISTRY/web_production-request" ;;
  *) echo "stand-in docker: unexpected call: $*" >&2; exit 2 ;;
esac
EOF2
chmod +x "$work/bin/docker"

# main: one, two (changes docker-compose.yml), three (changes the app only); aside is on no main.
cd "$work/repo"
git init -q -b main
commit() { git add -A && git -c user.name=robin -c user.email=robin@example.test -c commit.gpgsign=false commit -q --allow-empty -m "$1" && git rev-parse HEAD; }
mkdir scripts && echo 1 >docker-compose.yml && echo 1 >app && one=$(commit one)
echo 2 >docker-compose.yml && two=$(commit two)
git checkout -q -b aside && aside=$(commit aside) && git checkout -q main
echo 3 >app && three=$(commit three)

export REGISTRY=$work/registry
registry() { # commits whose two images are published; the last one is tagged main
  rm -rf "$REGISTRY" && mkdir "$REGISTRY"
  local app version
  for version in "$@"; do for app in web api; do echo "$version" | tee "$REGISTRY/${app}_$version" >"$REGISTRY/${app}_main"; done; done
}
production() { echo "$1" | tee "$REGISTRY/web_production" >"$REGISTRY/api_production"; }
press() { # the input; the run number is 77
  : >"$work/summary"
  PATH="$work/bin:$PATH" VERSION=$1 GITHUB_REPOSITORY=robin/trips GITHUB_RUN_ID=77 GITHUB_RUN_ATTEMPT=1 \
    GITHUB_STEP_SUMMARY=$work/summary bash "$here/tag-production.sh" >"$work/out" 2>&1
}
tagged() { # the commit both images must be tagged production with, or nothing
  local app
  for app in web api; do [[ $(cat "$REGISTRY/${app}_production" 2>/dev/null || true) == "$1" ]] || fail "$2: production of $app is not '$1'"; done
}
refused() { # input, the message, the production tag that must have stayed, and a name for the case
  rm -f "$REGISTRY/web_production-request"
  if press "$1"; then fail "$4: accepted"; fi
  grep -qF "::error::$2" "$work/out" || fail "$4: no message '$2'"
  tagged "$3" "$4"
  [[ ! -e $REGISTRY/web_production-request ]] || fail "$4: the server was asked to update"
}

registry "$one" "$two" "$three"
press "$one" || fail "the first version was refused"
tagged "$one" "the first version"
[[ $(<"$REGISTRY/web_production-request") == 77-1 ]] || fail "the request does not carry the run"
grep -qF "$one" "$work/summary" || fail "the summary does not name the first version"

press "" || fail "an empty input was refused"
tagged "$three" "an empty input is the newest version of main"
for version in "$one" "$three"; do grep -qF "$version" "$work/summary" || fail "the summary does not name $version"; done
grep -qF 'docker-compose.yml' "$work/summary" || fail "no warning that docker-compose.yml changed"
if grep -qF 'backup.sh' "$work/summary"; then fail "a warning for a file that did not change"; fi

production "$two"
press "$three" || fail "a newer version was refused"
if grep -qF 'docker-compose.yml' "$work/summary"; then fail "a warning while only the app changed"; fi
rm "$REGISTRY/web_production-request"
press "$three" || fail "the same version again was refused"
[[ -e $REGISTRY/web_production-request ]] || fail "the same version again asked the server nothing"

refused "$one" "$one is older than the version tagged production ($three)" "$three" "an older version"
production "$aside"
refused "$three" "The version tagged production ($aside) is not a commit of main" "$aside" "production on a commit of another branch"
production "${two//[0-9]/0}"
refused "$three" "The version tagged production (${two//[0-9]/0}) is not a commit of main" "${two//[0-9]/0}" "production on an unknown commit"
production "$one"
for bad in main "${two:0:12}" "$(tr a-f A-F <<<"$two")" "$two " "$two;id" "\$(id)" $'x\n::warning::y'; do
  refused "$bad" "The version must be a full commit hash" "$one" "the input '$bad'"
  if grep -q '::warning::' "$work/out"; then fail "the input reached the log as a command"; fi
done
refused "${two//[0-9]/0}" "${two//[0-9]/0} is not a commit of main" "$one" "an unknown commit"
echo "$aside" | tee "$REGISTRY/web_$aside" >"$REGISTRY/api_$aside"
refused "$aside" "$aside is not a commit of main" "$one" "a commit of another branch"
for app in web api; do
  registry "$one" "$two" && production "$one" && rm "$REGISTRY/${app}_$two"
  refused "$two" "There is no $app image of $two" "$one" "a version without its $app image"
  echo >"$REGISTRY/${app}_$two"
  refused "$two" "There is no $app image of $two" "$one" "an $app image that names no commit"
done
registry "$one" && production "$one" && echo >"$REGISTRY/web_main"
refused "" "No published version of main names its commit yet" "$one" "an empty input, and a newest version that names no commit"
rm "$REGISTRY/web_main"
refused "" "No published version of main names its commit yet" "$one" "an empty input, and nothing published"
registry "$one" "$two" && production "$one" && touch "$REGISTRY/down"
refused "$two" "Could not read" "$one" "a registry that does not answer"

echo "selftest: tag-production tags only a published, not older version of main, and says what it did"
