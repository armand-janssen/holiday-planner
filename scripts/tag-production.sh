#!/bin/bash
# The deploy button (NFR-28), run by .github/workflows/deploy.yml: checks the chosen version and
# gives its web and api images on ghcr.io the tag `production`. scripts/deploy.sh on the server
# sees that and updates the app; nothing here knows the server.
# VERSION: a full commit hash, or empty for the newest published version of main. Needs the
# GITHUB_* variables of a run, main checked out with its whole history, and docker logged in.
# Last, it pushes web:production-request, a tiny image labelled with the run: a tag that is given
# again to the same version does not change, so this is how the server sees every press of the
# button, and that both tags have moved.
# Its own check: bash scripts/tag-production.test.sh
set -euo pipefail

images=ghcr.io/$GITHUB_REPOSITORY
version=${VERSION-}
refuse() { echo "::error::$*"; exit 1; }

# Sets `revision` to the commit image $1 names (a label of its build), or to nothing when there is
# no such image. Any other failure stops, so an unreachable registry never looks like a missing tag.
read_revision() {
  local errors
  errors=$(mktemp)
  if ! revision=$(docker buildx imagetools inspect --format '{{index .Image.Config.Labels "org.opencontainers.image.revision"}}' "$1" 2>"$errors"); then
    [[ $(<"$errors") == *": not found" ]] || { cat "$errors"; refuse "Could not read $1 (see the log)"; }
    revision=
  fi
  rm "$errors"
}

if [[ -z $version ]]; then
  read_revision "$images-web:main"
  version=$revision
  [[ -n $version ]] || refuse "No published version of main names its commit yet: wait for the CI run of main, or give a commit hash"
fi
# The input is not repeated in the message: until here it can be any text.
[[ $version =~ ^[0-9a-f]{40}$ ]] || refuse "The version must be a full commit hash (40 characters, 0-9 and a-f) of main"
git merge-base --is-ancestor "$version" HEAD 2>/dev/null || refuse "$version is not a commit of main"
for app in web api; do
  read_revision "$images-$app:$version"
  [[ $revision == "$version" ]] ||
    refuse "There is no $app image of $version on ghcr.io that names its commit: its CI run did not publish one, or it is too old"
done

read_revision "$images-web:production"
previous=$revision
if [[ -n $previous ]]; then
  git merge-base --is-ancestor "$previous" HEAD 2>/dev/null ||
    refuse "The version tagged production ($previous) is not a commit of main, so older or newer cannot be told: put the tag on a version of main by hand first, see Deploy in the README"
  git merge-base --is-ancestor "$previous" "$version" ||
    refuse "$version is older than the version tagged production ($previous), which may have changed the database: go back by hand, see Deploy in the README"
fi

for app in web api; do
  # An exact copy: the tag names the very image CI tested, not an index around it.
  docker buildx imagetools create --prefer-index=false -t "$images-$app:production" "$images-$app:$version"
done
context=$(mktemp -d)
echo "$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" >"$context/request"
printf '%s\n' 'FROM scratch' 'COPY request /' >"$context/Dockerfile"
docker build --provenance=false --push --label "request=$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" \
  -t "$images-web:production-request" "$context"

{
  echo "### Tagged \`production\`"
  echo
  echo "- Before: ${previous:-none, this is the first}"
  echo "- Now: $version"
  echo
  echo "The server fetches it within a few minutes and reports the result itself (see Deploy in the README)."
  if [[ -n $previous ]]; then
    changed=$(git diff --name-only "$previous" "$version" -- docker-compose.yml .env.example \
      scripts/backup.sh scripts/deploy.sh scripts/setup-server.sh scripts/setup-server.alloy)
    if [[ -n $changed ]]; then
      echo
      echo "**These files changed between the two, and the button does not update them on the server:**"
      echo
      echo '```'
      echo "$changed"
      echo '```'
    fi
  fi
} >>"$GITHUB_STEP_SUMMARY"
echo "Tagged $version production"
