#!/usr/bin/env bash
# Opens or updates one GitHub issue labelled `flaky` for each flaky test in the
# list scripts/flaky-tests.mjs writes, for the nightly flake hunt
# (.github/workflows/flake-hunt.yml). An issue is found again by its exact
# title, `Flaky test: <test>`: an open one gets a comment, a closed one is
# reopened with it, and a test without one gets a new issue. Needs gh (signed
# in, or GH_TOKEN) and jq. DRY_RUN=true prints the changes instead of making
# them.
#
# Usage: RUN_URL=<url of the run> scripts/flaky-issues.sh <flaky.json>
set -euo pipefail

file="${1:?usage: RUN_URL=<url> scripts/flaky-issues.sh <flaky.json>}"
run="${RUN_URL:?RUN_URL must link to the run that found the flakes}"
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

existing="$(gh issue list --label flaky --state all --limit 1000 --json number,title,state)"
while IFS=$'\t' read -r test runs failed; do
  title="Flaky test: ${test}"
  note="Failed ${failed} of ${runs} runs in the flake hunt on ${commit:0:12}: ${run}"
  read -r number state < <(jq -r --arg title "${title}" \
    'map(select(.title == $title)) | first // empty | "\(.number) \(.state)"' <<<"${existing}") || true
  if [ -z "${number}" ]; then
    write issue create --label flaky --title "${title}" --body "\`${test}\` passed some runs and failed others.

${note}

An end-to-end test reproduces under CPU contention with \`mise run e2e:stress -- <spec file>\`. Close this issue once the test is fixed; the flake hunt reopens it if the test flakes again."
  elif [ "${state}" = CLOSED ]; then
    write issue reopen "${number}" --comment "Flaky again. ${note}"
  else
    write issue comment "${number}" --body "Flaky again. ${note}"
  fi
done < <(jq -r '.[] | [.test, .runs, .failed] | @tsv' "${file}")
