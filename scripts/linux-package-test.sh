#!/usr/bin/env bash
# Installs each Linux package of the desktop app in a disposable container of the
# distribution it is for, checks it, starts it, and removes it again
# (scripts/linux-package-check.sh runs inside): the deb in Ubuntu 24.04 and Debian
# stable, the rpm in Fedora, the pacman package in Arch Linux. Run after
# `pnpm --filter @partycast/desktop package` on Linux; needs Docker.
#
# Usage: scripts/linux-package-test.sh [deb|rpm|pacman ...]
# Without arguments, tests every package in apps/desktop/dist. The containers are
# removed when they finish, publish no ports, and see the packages and this script
# read-only. PARTYCAST_DEB_IMAGES replaces the deb's images, space-separated, for a
# machine that cannot reach one distribution's mirrors; CI never sets it.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dist="${root}/apps/desktop/dist"
check="${root}/scripts/linux-package-check.sh"

# One package of `pattern` in dist, or nothing.
package() {
  local matches
  shopt -s nullglob
  # shellcheck disable=SC2206 # $1 is a glob, expanded on purpose.
  matches=("${dist}"/$1)
  shopt -u nullglob
  if [ "${#matches[@]}" -ne 1 ]; then
    echo "Expected one ${1} in ${dist}, found ${#matches[@]}" >&2
    return 1
  fi
  basename "${matches[0]}"
}

# Runs the check for `format` on `file` in `image`.
run() {
  local image="$1" format="$2" file="$3"
  echo "::group::${format} on ${image}"
  docker run --rm --pull=missing --network=bridge \
    --mount "type=bind,source=${dist},target=/dist,readonly" \
    --mount "type=bind,source=${check},target=/check.sh,readonly" \
    "${image}" bash /check.sh "${format}" "/dist/${file}"
  echo "::endgroup::"
}

formats=("$@")
if [ "${#formats[@]}" -eq 0 ]; then
  formats=(deb rpm pacman)
fi

for format in "${formats[@]}"; do
  case "${format}" in
    deb)
      deb="$(package '*.deb')"
      read -r -a images <<<"${PARTYCAST_DEB_IMAGES:-ubuntu:24.04 debian:stable}"
      for image in "${images[@]}"; do
        run "${image}" deb "${deb}"
      done
      ;;
    rpm) run fedora:latest rpm "$(package '*.rpm')" ;;
    pacman) run archlinux:latest pacman "$(package '*.pkg.tar.zst')" ;;
    *)
      echo "usage: scripts/linux-package-test.sh [deb|rpm|pacman ...]" >&2
      exit 2
      ;;
  esac
done
echo "Every package installed, started and left nothing behind."
