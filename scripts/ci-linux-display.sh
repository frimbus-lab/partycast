#!/usr/bin/env bash
# Prepares a Linux CI runner for the Electron end-to-end suites: a virtual
# display, the colour emoji font the visual scenarios expect, and the user
# namespaces Chromium's sandbox needs. GitHub's Ubuntu image already has the
# packages; other runner images may not.
set -euo pipefail

if ! dpkg -s xvfb fonts-noto-color-emoji >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends xvfb fonts-noto-color-emoji
fi

# Ubuntu 24.04 blocks the unprivileged user namespaces Chromium's sandbox uses.
if [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
fi
