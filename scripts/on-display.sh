#!/usr/bin/env bash
# Runs a command on the virtual display the desktop end-to-end suites use on
# Linux, in CI and here: 1920x1080 at 24 bits, on a free display number. The
# `ci:*` tasks (mise.toml) and scripts/e2e-stress.sh go through it.
#
# Usage: scripts/on-display.sh <command> [argument...]
set -euo pipefail

exec xvfb-run -a -s "-screen 0 1920x1080x24" "$@"
