#!/usr/bin/env bash
# Opens or updates one GitHub issue when a scheduled workflow run fails, so a red nightly
# or mutation run is seen by whoever reads the issues and not only by whoever opens the
# Actions tab (.github/workflows/nightly.yml, mutation.yml). The issue is found again by
# its exact title, `Scheduled run failed: <workflow>`: an open one gets a comment, a closed
# one is reopened with it, and a workflow without one gets a new issue. Needs gh (signed
# in, or GH_TOKEN) and jq. DRY_RUN=true prints the changes instead of making them.
#
# Usage: RUN_URL=<url of the run> RESULTS=<toJSON(needs)> scripts/scheduled-failure-issue.sh <workflow>
set -euo pipefail

workflow="${1:?usage: RUN_URL=<url> RESULTS=<json> scripts/scheduled-failure-issue.sh <workflow>}"
run="${RUN_URL:?RUN_URL must link to the run that failed}"
commit="${GITHUB_SHA:-$(git rev-parse HEAD)}"

# Runs a gh command that changes the repository, or only prints it in a dry run.
write() {
  if [ "${DRY_RUN:-false}" = true ]; then
    printf 'dry run: gh'
    printf ' %q' "$@"
    printf '\n'
  else
    gh "$@" </dev/null
  fi
}

# The jobs that did not succeed, from the workflow's `needs` context.
failed="$(jq -r '[to_entries[] | select(.value.result == "failure" or .value.result == "cancelled") | .key] | join(", ")' <<<"${RESULTS:-{\}}")"
title="Scheduled run failed: ${workflow}"
note="Failed on ${commit:0:12}${failed:+ (${failed})}: ${run}"

existing="$(gh issue list --search "\"${title}\" in:title" --state all --limit 100 --json number,title,state)"
read -r number state < <(jq -r --arg title "${title}" \
  'map(select(.title == $title)) | first // empty | "\(.number) \(.state)"' <<<"${existing}") || true
if [ -z "${number:-}" ]; then
  write issue create --title "${title}" --body "The scheduled \`${workflow}\` workflow failed on the default branch.

${note}

A scheduled run gates no pull request, so nothing else reports this. Close this issue once the run is green again; the next failed run reopens it."
elif [ "${state}" = CLOSED ]; then
  write issue reopen "${number}" --comment "Failed again. ${note}"
else
  write issue comment "${number}" --body "Failed again. ${note}"
fi
