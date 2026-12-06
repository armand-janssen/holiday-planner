#!/usr/bin/env bash
# One-time setup: labels + GitHub Project for holiday-planner.
# Run from the repo root after pushing to GitHub:
#   gh auth refresh -h github.com -s project   # gives gh access to Projects (once)
#   bash setup-github.sh
set -euo pipefail

REPO=armand-janssen/holiday-planner-tracker  # issues and the board live here, not in the code repo
OWNER=${REPO%%/*}
TITLE="Holiday Planner"
echo "Setting up $REPO"

# --- Labels ---
label() { gh label create -R "$REPO" "$1" --color "$2" --description "$3" --force; }
label enhancement "1D76DB" "New functionality"
label bug     "D73A4A" "Something is broken"
label chore   "C5DEF5" "Maintenance, refactor, config"
label idea    "FBCA04" "Brainstorm, not decided yet"
label fe      "5319E7" "Web frontend"
label be      "0E8A16" "Backend / API"
label i18n    "006B75" "Translations"

# Remove GitHub's default labels we don't use
for l in documentation duplicate "good first issue" "help wanted" invalid question; do  # wontfix stays: the triage skill uses it
  gh label delete -R "$REPO" "$l" --yes 2>/dev/null || true
done

# --- Project ---
# Re-running must not create a second project with the same title.
NUM=$(gh project list --owner "$OWNER" --format json \
  -q ".projects[] | select(.title == \"$TITLE\") | .number" | head -n1)
if [ -n "$NUM" ]; then
  echo "Project #$NUM already exists, skipping project setup."
  exit 0
fi

NUM=$(gh project create --owner "$OWNER" --title "$TITLE" --format json -q .number)
gh project link "$NUM" --owner "$OWNER" --repo "${REPO##*/}"
gh project field-create "$NUM" --owner "$OWNER" --name "Priority" \
  --data-type SINGLE_SELECT --single-select-options "High,Normal,Low"

echo
echo "Done. Project #$NUM created and linked."
echo "Finish in the browser (Project > Settings / Workflows):"
echo "  1. Status field: rename options to Ideas, Todo, Doing, Done"
echo "  2. Workflows: turn on 'Auto-add to project' (this repo) and 'Item closed -> Done'"
echo "  3. Add a table view named 'Ideas' filtered to: label:idea"
