#!/usr/bin/env bash
# Checks that a desktop client already released still works with partycast-server
# as this tree builds it: runs an earlier release's own desktop end-to-end tests
# (`scripts/desktop-server-e2e.sh` at that tag) against this tree's release server.
# The tag is checked out in a temporary git worktree, its dependencies installed,
# and its script's server build replaced by this tree's binary; the worktree is
# removed afterwards. On failure, its Playwright results are copied to
# apps/desktop/test-results/compat-<tag>. The old tag runs with this tree's Node.js
# and pnpm. Linux needs a display (e.g. xvfb-run).
#
# Usage: scripts/compat-e2e.sh [tag] [playwright argument...]
#   tag   the earlier release, default the newest one (the highest vX.Y.Z tag)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -gt 0 ]; then
  tag="$1"
  shift
  if ! git rev-parse --verify --quiet "refs/tags/${tag}" >/dev/null; then
    git fetch --no-tags origin "refs/tags/${tag}:refs/tags/${tag}"
  fi
else
  # The newest release is the client most people run. A fixed default would go on testing
  # an old client long after newer ones were released.
  git fetch --quiet --tags origin || echo "compat-e2e: could not fetch tags; using the local ones" >&2
  tag="$(git tag --list 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
  if [ -z "${tag}" ]; then
    echo "compat-e2e: no release tag (vX.Y.Z) found; name one" >&2
    exit 1
  fi
fi
echo "compat-e2e: the client of ${tag} against this tree's server" >&2

cargo build --locked --release -p partycast-server --bin partycast-server
binary="${PWD}/target/release/partycast-server"
results="${PWD}/apps/desktop/test-results/compat-${tag}"

parent="$(mktemp -d)"
old="${parent}/partycast-${tag}"
trap 'git worktree remove --force "${old}" 2>/dev/null || true; git worktree prune; rm -rf "${parent}"' EXIT
git worktree add --detach "${old}" "${tag}"

# The old script builds the server of its own tree. Instead, it gets this tree's,
# at the relative path it expects, and a build_release_server that only names it:
# relative to the old tree for a release whose script puts ${PWD} before it, and
# absolute for a later one, whose script takes the path as it is.
mkdir -p "${old}/target/release"
cp "${binary}" "${old}/target/release/partycast-server"
cat >>"${old}/scripts/lib/release-server.sh" <<'OVERRIDE'

# Added by compat-e2e.sh: the server under test is already built, from a newer tree.
build_release_server() {
  server=target/release/partycast-server
  grep -q '"${PWD}/${server}"' scripts/desktop-server-e2e.sh || server="${PWD}/${server}"
}
OVERRIDE

status=0
(cd "${old}" && pnpm install --frozen-lockfile && scripts/desktop-server-e2e.sh "$@") || status=$?
if [ "${status}" -ne 0 ] && [ -d "${old}/apps/desktop/test-results" ]; then
  rm -rf "${results}"
  mkdir -p "$(dirname "${results}")"
  cp -R "${old}/apps/desktop/test-results" "${results}"
  echo "compat-e2e: ${tag} failed against this server; results in ${results}" >&2
fi
exit "${status}"
