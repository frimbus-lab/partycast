#!/usr/bin/env bash
# Runs on this machine the Linux jobs that CI (.github/workflows/ci.yml) would
# run for the current branch: `mise run ci:<job>` for each, the task CI's job
# runs too, one at a time in CI's order and with CI=1, then prints each job's
# result and duration. scripts/ci-changes.sh chooses the jobs from the commits
# since origin/main, exactly as CI does for a pull request; Check always runs.
# Uncommitted changes are tested but select no jobs. Each job's output is also
# saved in target/ci-local/<job>.log.
#
# Optional: CI on GitHub is what gates a pull request (CONTRIBUTING.md). Linux
# only. `mise tasks` says what each `ci:*` task needs: Docker for most, xvfb-run
# for the desktop ones, rpmbuild and bsdtar for the packages. What CI's runner
# gets as root is not done here: scripts/ci-linux-display.sh, and the system
# libraries of Playwright's browsers (`playwright install-deps`).
#
# Usage: scripts/ci-local.sh [--all] [--from <job>]
#   --all         run every Linux job, whatever changed
#   --from <job>  resume at <job>, skipping the jobs before it
# The Windows jobs cannot run here: a draft pull request runs them on GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."

all=false
from=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --all) all=true && shift ;;
    --from) from="${2:?--from needs a job name}" && shift 2 ;;
    *) echo "usage: scripts/ci-local.sh [--all] [--from <job>]" >&2 && exit 2 ;;
  esac
done

# Without a diff to read, ci-changes.sh selects every job.
if [ "${all}" = true ]; then
  selection="$(scripts/ci-changes.sh)"
else
  selection="$(scripts/ci-changes.sh origin/main HEAD)"
fi

# Check, then the jobs of ci-changes.sh in its order. Two of them have nothing to
# run here: `test` selects a Windows job, and `server` builds for CI's other
# runners what each job here builds itself, into the one target directory.
jobs=(check)
declare -A selected=([check]=true)
while IFS='=' read -r job value; do
  job="${job//_/-}"
  selected[${job}]="${value}"
  case "${job}" in
    test | server) ;;
    *) jobs+=("${job}") ;;
  esac
done <<<"${selection}"

if [ -n "${from}" ] && [[ " ${jobs[*]} " != *" ${from} "* ]]; then
  echo "unknown job: ${from}; one of: ${jobs[*]}" >&2
  exit 2
fi

export CI=1
logs=target/ci-local
mkdir -p "${logs}"
summary=()
failed=false
reached=false
for job in "${jobs[@]}"; do
  if [ "${job}" = "${from:-check}" ]; then reached=true; fi
  if [ "${selected[${job}]:-false}" != true ]; then
    summary+=("$(printf '%-16s %-12s' "${job}" "not selected")")
  elif [ "${reached}" = false ]; then
    summary+=("$(printf '%-16s %-12s' "${job}" "skipped")")
  else
    echo "ci:local: ${job}"
    start=${SECONDS}
    if mise run "ci:${job}" 2>&1 | tee "${logs}/${job}.log"; then result=passed; else result=FAILED failed=true; fi
    summary+=("$(printf '%-16s %-12s %4ss' "${job}" "${result}" "$((SECONDS - start))")")
  fi
done

echo
echo "ci:local summary (${SECONDS}s; logs in ${logs}):"
printf '  %s\n' "${summary[@]}"
for job in test desktop package; do
  if [ "${selected[${job}]:-false}" = true ]; then
    echo "  CI also runs ${job^} (Windows), which cannot run here; a draft pull request runs it."
  fi
done
echo "  macOS runs nightly (nightly.yml), not per pull request."
[ "${failed}" = false ]
