#!/bin/bash
# Gives each entry of changelog.json without a hash the date and short hash of the commit that added
# its line. For CI, before the images are built; run it in the root of a checkout with the whole history.
set -euo pipefail

# In a shallow checkout git blames the oldest commit it has.
[[ $(git rev-parse --is-shallow-repository) == false ]] || { echo "fill-changelog: needs the whole history" >&2; exit 1; }

number=0 filled=
while IFS= read -r line; do
  number=$((number + 1))
  if [[ $line == *'"nl":'* && $line != *'"hash":'* ]]; then
    blame=$(git blame -p -L "$number,$number" -- changelog.json)
    fields=$(git show -s --abbrev=7 --format='"date": "%cs", "hash": "%h"' "${blame%% *}")
    line="  { $fields,${line#*\{}"
  fi
  filled+=$line$'\n'
done <<<"$(<changelog.json)"
printf %s "$filled" >changelog.json
