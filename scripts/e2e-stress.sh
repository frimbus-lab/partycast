#!/usr/bin/env bash
# Hunts flaky desktop end-to-end tests before CI meets them: runs each test of
# the given spec files 10 times while pinned to two CPUs with taskset, the
# contention that exposes timing races, then reports each test that failed as
# flaky (some runs) or failing (every run). The builds run before the pinning.
# Linux only; needs xvfb-run, and Docker for `*.livekit.spec.ts`.
#
# Usage: scripts/e2e-stress.sh [--repeat <n>] [--cpus <list>] [spec...]
#   spec          a file in apps/desktop/e2e, by name or path; defaults to the
#                 spec files changed against origin/main
#   --repeat <n>  runs of each test (default 10)
#   --cpus <list> the taskset CPU list (default 0,1); one CPU stresses harder
# Exits 0 when every test passed every run, 1 when a test is flaky, 2 when a
# test failed every run, and 3 when a project produced no results at all.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

repeat=10
cpus=0,1
specs=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --repeat) repeat="$2" && shift 2 ;;
    --cpus) cpus="$2" && shift 2 ;;
    -*) echo "unknown option: $1" >&2 && exit 2 ;;
    *) specs+=("$(basename "$1")") && shift ;;
  esac
done

if [ "${#specs[@]}" -eq 0 ]; then
  base="$(git merge-base origin/main HEAD)"
  while IFS= read -r file; do
    specs+=("$(basename "${file}")")
  done < <(git diff --name-only --diff-filter=d "${base}" -- 'apps/desktop/e2e/*.spec.ts')
fi
if [ "${#specs[@]}" -eq 0 ]; then
  echo "No spec file changed against origin/main; name one: mise run e2e:stress -- chat.server.spec.ts" >&2
  exit 2
fi

# The Playwright project of a spec file, by the names playwright.config.ts matches.
project_of() {
  case "$1" in
    *visual.spec.ts) echo visual ;;
    *server.spec.ts) echo server ;;
    *livekit.spec.ts) echo voice ;;
    *) echo app ;;
  esac
}

declare -A files=()
for spec in "${specs[@]}"; do
  if [ ! -f "apps/desktop/e2e/${spec}" ]; then
    echo "No such spec file: apps/desktop/e2e/${spec}" >&2
    exit 2
  fi
  project="$(project_of "${spec}")"
  files[${project}]+="e2e/${spec} "
done

# Unpinned, so the compilers do not take ten times as long.
if [ -n "${files[server]:-}${files[voice]:-}" ]; then build_release_server; fi

outcomes="$(mktemp)"
trap 'rm -f "${outcomes}"' EXIT
export PARTYCAST_E2E_OUTCOMES="${outcomes}"
status=0
for project in app visual server voice; do
  [ -n "${files[${project}]:-}" ] || continue
  read -r -a list <<<"${files[${project}]}"
  echo "e2e:stress: ${project}: ${list[*]}, ${repeat} runs each, on CPUs ${cpus}"
  before="$(wc -l <"${outcomes}")"
  taskset -c "${cpus}" xvfb-run -a -s "-screen 0 1920x1080x24" \
    scripts/e2e-repeat.sh "${project}" "${repeat}" "${list[@]}" || true
  if [ "$(wc -l <"${outcomes}")" -eq "${before}" ]; then
    echo "e2e:stress: the ${project} project recorded no results; see its output above" >&2
    status=3
  fi
done

echo
verdict=0
node scripts/flaky-tests.mjs summarize "${outcomes}" || verdict=$?
exit "$((status > verdict ? status : verdict))"
