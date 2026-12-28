#!/bin/bash
# Self-check of fill-changelog.sh on a git repository of its own:
#   bash scripts/fill-changelog.test.sh
set -euo pipefail

script=$(cd "$(dirname "$0")" && pwd)/fill-changelog.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail() { echo "selftest: FAIL, $*" >&2; cat changelog.json >&2; exit 1; }

export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=robin GIT_AUTHOR_EMAIL=robin@example.com GIT_COMMITTER_NAME=robin GIT_COMMITTER_EMAIL=robin@example.com
# The date of the merge counts, not that of the work.
commit() { git add . && GIT_AUTHOR_DATE="2026-01-01T12:00:00Z" GIT_COMMITTER_DATE="$1T12:00:00Z" git commit -qm "$1" && git rev-parse HEAD | cut -c1-7; }

git init -q "$work/repo" && cd "$work/repo"
by_hand='  { "date": "2026-01-02", "hash": "abcdef0", "nl": "met de hand", "en": "by hand" }'
printf '%s\n' '[' '  { "nl": "een", "en": "one" },' "$by_hand" ']' >changelog.json
first=$(commit 2026-02-01)
printf '%s\n' '[' '  { "nl": "twee {x} & \"y\"", "en": "two" },' '  { "nl": "een", "en": "one" },' "$by_hand" ']' >changelog.json
second=$(commit 2026-03-01)
echo later >other && commit 2026-04-01 >/dev/null

bash "$script"
printf '%s\n' '[' "  { \"date\": \"2026-03-01\", \"hash\": \"$second\", \"nl\": \"twee {x} & \\\"y\\\"\", \"en\": \"two\" }," \
  "  { \"date\": \"2026-02-01\", \"hash\": \"$first\", \"nl\": \"een\", \"en\": \"one\" }," "$by_hand" ']' >"$work/expected"
cmp -s "$work/expected" changelog.json || fail "expected: $(cat "$work/expected")"

bash "$script"
cmp -s "$work/expected" changelog.json || fail "a second run changed the file"

git checkout -q changelog.json
git clone -q --depth 1 "file://$work/repo" "$work/shallow" && cd "$work/shallow"
if bash "$script" 2>/dev/null; then fail "a shallow checkout was accepted"; fi
git diff --quiet || fail "a refused run changed the file"

echo "selftest: ok"
