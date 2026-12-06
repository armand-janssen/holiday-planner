#!/bin/sh
# Reports the size of each image in the limits file (default: image-size-limits.txt next to this
# script) as a Markdown table, also in the GitHub Actions run summary when GITHUB_STEP_SUMMARY is
# set, and fails when an image is above its limit or missing (NFR-27).
# The size is that of the files in the image (du inside it), in MB of 1,000,000 bytes: the same on
# every image store, unlike `docker images`, which on Docker Desktop's containerd store also counts
# the compressed download.
set -u

limits=${1:-$(dirname "$0")/image-size-limits.txt}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}
failed=0
rows=0
errors=$(mktemp)
trap 'rm -f "$errors"' EXIT
table="| Image | Size (MB) | Limit (MB) |
|---|---:|---:|"

if [ ! -r "$limits" ]; then
  echo "::error::The limits file $limits cannot be read" >&2
  exit 1
fi

# The || reads a last line without a newline too.
while read -r image limit || [ -n "$image" ]; do
  case $image in '' | '#'*) continue ;; esac
  rows=$((rows + 1))
  case $limit in
    '' | *[!0-9]* | ??????*)
      echo "::error::The line \"$image $limit\" in $limits has no limit in whole MB" >&2
      failed=1
      continue
      ;;
  esac
  # --pull never: an image that was not built here is missing, not fetched from a registry.
  size=missing
  if out=$(docker run --rm --pull never --user root --entrypoint du "$image" -sxk / </dev/null 2>"$errors"); then
    reason="du printed \"$out\" instead of a size"
    # Only a whole number of KiB above 0, then du's tab: anything else is no size, not 0.
    kib=${out%%[!0-9]*}
    case $kib in
      '' | 0*) ;;
      *) case ${out#"$kib"} in [[:space:]]*) size=$(echo "$kib" | awk '{ printf "%d", $1 * 1024 / 1000000 + 0.5 }') ;; esac ;;
    esac
  else
    reason=$(tr '\n' ' ' < "$errors")
  fi
  table="$table
| $image | $size | $limit |"
  if [ "$size" = missing ]; then
    echo "::error::Image $image has no size (limit $limit MB): $reason" >&2
    failed=1
  elif [ "$size" -gt "$limit" ]; then
    echo "::error::Image $image is $size MB, above its limit of $limit MB" >&2
    failed=1
  fi
done < "$limits"

if [ "$rows" -eq 0 ]; then
  echo "::error::The limits file $limits names no image" >&2
  exit 1
fi

printf '## Image sizes\n\n%s\n' "$table" | tee -a "$summary"
exit "$failed"
