#!/bin/sh
# Deletes the old versions of one container image of a user on ghcr.io (NFR-28). Keeps the newest
# KEEP tagged versions by creation time (then id), and those tagged main or production wherever they
# are. The deploy button's request (tagged production-request, see tag-production.sh) is kept too, and is
# no version of the app: it does not count, here or as the newest. It
# deletes the older tagged versions, and the untagged versions older than the newest tagged one.
# Such a version is an orphan, left when a re-run moved its tags: the publish job pushes single
# image manifests only, never an index whose parts would be untagged versions. An untagged version
# newer than every tagged one is kept: it may be a push whose tags the listing does not show yet.
# Times are compared as numbers, so 10:00:00Z and 10:00:00.5Z sort right. Prints each version with "keep" or "delete" first; with
# DRY_RUN=1 it only prints. A failed or unexpected listing deletes nothing; a failed deletion stops.
# Usage: sh scripts/ghcr-cleanup.sh OWNER IMAGE KEEP   (gh logged in, or GH_TOKEN set)
# Its own check: sh scripts/ghcr-cleanup.test.sh
set -eu

if [ "$#" -ne 3 ]; then
  echo "usage: $0 OWNER IMAGE KEEP" >&2
  exit 1
fi
owner=$1
image=$2
keep=$3
case $keep in
  '' | *[!0-9]*)
    echo "::error::KEEP must be a whole number, not \"$keep\"" >&2
    exit 1
    ;;
esac

versions="/users/$owner/packages/container/$image/versions"
# Not piped into jq: a failed listing must stop the script, not look like an empty one.
listing=$(gh api --paginate "$versions?per_page=100")
plan=$(printf '%s' "$listing" | jq -rs --argjson keep "$keep" '
  add // []
  | if type != "array" or any(.[]; type != "object" or (.id | type) != "number"
        or (.created_at | type) != "string" or (.metadata.container.tags | type) != "array")
    then error("unexpected listing; nothing deleted") else . end
  | map({ id, created_at, tags: .metadata.container.tags,
      t: (.created_at | (sub("\\.[0-9]+"; "") | fromdateiso8601)
        + ((capture("\\.(?<f>[0-9]+)").f | "0." + . | tonumber) // 0)) })
  | sort_by(.t, .id) | reverse
  | (map(select(.tags | index("production-request"))) | map(. + { keep: true })) as $request
  | map(select(.tags | index("production-request") | not))
  | (map(select(.tags != [])) | first) as $newest
  | $request + (map(select(.tags != [])) | to_entries
      | map(.value + { keep: (.key < $keep or any(.value.tags[]; . == "main" or . == "production")) }))
    + map(select(.tags == [])
      | . + { keep: ($newest == null or [.t, .id] > [$newest.t, $newest.id]) })
  | .[] | (if .keep then "keep" else "delete" end)
    + " \(.id) \(.created_at) \(if .tags == [] then "(untagged)" else .tags | join(",") end)"')

echo "$image:"
printf '%s\n' "$plan"
if [ "${DRY_RUN:-0}" = 1 ]; then
  exit 0
fi
printf '%s\n' "$plan" | while read -r action id _; do
  if [ "$action" = delete ]; then
    gh api --method DELETE "$versions/$id" > /dev/null
  fi
done
