#!/usr/bin/env bash
# Runs on this machine the Linux jobs that CI (.github/workflows/ci.yml) would
# run for the current branch, one at a time in CI's order, with CI=1 and the
# desktop suites on CI's virtual display, then prints each job's result and
# duration. scripts/ci-changes.sh chooses the jobs from the commits since
# origin/main, exactly as CI does for a pull request; Check always runs.
# Uncommitted changes are tested but select no jobs. Linux only; the image,
# LiveKit and voice jobs need Docker. Each job's output is also saved in
# target/ci-local/<job>.log.
#
# Usage: scripts/ci-local.sh [--all] [--from <job>]
#   --all         run every Linux job, whatever changed
#   --from <job>  resume at <job>, skipping the jobs before it
# Jobs: check smoke image livekit api desktop desktop-server desktop-voice watch package.
# The Windows jobs cannot run here: a draft pull request runs them on GitHub. The
# package job builds the rpm only where rpmbuild is installed, and the pacman package
# only where bsdtar is; CI's runner installs both.
set -euo pipefail
cd "$(dirname "$0")/.."

jobs=(check smoke image livekit api desktop desktop-server desktop-voice watch package)
display=(xvfb-run -a -s "-screen 0 1920x1080x24")

# Each job's steps, as in ci.yml. PARTYCAST_EXPECT_SEED_PROTECTION stays unset: CI's
# runner has no keyring, but a workstation may have one.
run_job() {
  case "$1" in
    check) mise run setup && mise run check ;;
    smoke) mise run smoke ;;
    image) mise run test:image ;;
    livekit) mise run test:livekit ;;
    api) mise run test:api ;;
    desktop)
      pnpm install --frozen-lockfile && mise run test:electron-crypto &&
        "${display[@]}" mise run test:desktop
      ;;
    desktop-server) pnpm install --frozen-lockfile && "${display[@]}" mise run test:desktop-server ;;
    desktop-voice) pnpm install --frozen-lockfile && "${display[@]}" mise run test:desktop-voice ;;
    watch)
      pnpm install --frozen-lockfile && mise run test:watch && mise run test:watch-livekit
      ;;
    package) package_linux ;;
  esac
}

# The Linux packages this machine can build, installed in containers (Docker).
package_linux() {
  local formats=(deb)
  if command -v bsdtar >/dev/null; then formats+=(pacman); else echo "ci:local: no bsdtar; skipping pacman"; fi
  if command -v rpmbuild >/dev/null; then formats+=(rpm); else echo "ci:local: no rpmbuild; skipping rpm"; fi
  rm -rf apps/desktop/dist
  # File modes as on CI's runner, not a workstation's group-writable default.
  umask 022
  pnpm install --frozen-lockfile &&
    pnpm --filter @partycast/desktop exec electron-vite build &&
    pnpm --filter @partycast/desktop exec electron-builder --publish never --linux AppImage "${formats[@]}" &&
    scripts/linux-package-test.sh "${formats[@]}"
}

all=false
from=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --all) all=true && shift ;;
    --from) from="${2:?--from needs a job name}" && shift 2 ;;
    *) echo "usage: scripts/ci-local.sh [--all] [--from <job>]" >&2 && exit 2 ;;
  esac
done
if [ -n "${from}" ] && [[ " ${jobs[*]} " != *" ${from} "* ]]; then
  echo "unknown job: ${from}; one of: ${jobs[*]}" >&2
  exit 2
fi

declare -A selected=([check]=true)
if [ "${all}" = true ]; then
  for job in "${jobs[@]}"; do selected[${job}]=true; done
  selected[test]=true
else
  while IFS='=' read -r job value; do
    selected[${job//_/-}]="${value}"
  done < <(scripts/ci-changes.sh origin/main HEAD)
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
    if (run_job "${job}") 2>&1 | tee "${logs}/${job}.log"; then result=passed; else result=FAILED failed=true; fi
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
