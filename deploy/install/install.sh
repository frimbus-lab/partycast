#!/bin/sh
# Installs a PartyCast server on a Linux host, then runs its setup wizard.
#
#   curl -fsSLO https://github.com/frimbus-lab/partycast/releases/latest/download/install.sh
#   sudo sh install.sh
#
# What it does, and nothing else (docs/hosting.md, docs/adr/0026):
#   1. Downloads partycast-server for this architecture from GitHub Releases
#      with the release's checksums, and refuses to continue unless they match.
#   2. Downloads the upstream livekit-server release this version is tested
#      with, and checks it against the SHA-256 written below.
#   3. Installs both in /usr/local/bin, keeping a replaced partycast-server as
#      partycast-server.previous for `partycast-server rollback`.
#   4. Creates the partycast system account, /var/lib/partycast (mode 0700) and
#      /etc/partycast (mode 0750).
#   5. Runs `partycast-server setup`, which asks before every other change.
# Downloads go to a temporary directory and nothing downloaded is passed to a
# shell. Running it again upgrades or repairs an installation.
#
# Options:
#   --version X.Y.Z   install this release instead of the newest one
#   --no-livekit      no voice: skip livekit-server
#   --no-setup        install only; run `sudo partycast-server setup` later
#   --any-distribution  continue on a distribution not listed below
#   Any other option (such as --yes or --answers FILE) goes to `setup`.
set -eu

REPOSITORY="frimbus-lab/partycast"
# The LiveKit release `mise.toml` pins and the media tests run against, with the
# SHA-256 of its upstream archives (github.com/livekit/livekit/releases).
LIVEKIT_VERSION="1.13.11"
LIVEKIT_SHA256_x86_64="1e9ee90ca301e1842b2887fc77cb122759756a9c8aeb4334ee91de3325ec43fb"
LIVEKIT_SHA256_aarch64="2af6ce091d6b3c79d1677f8ff1bbb91a8007f40b2325c059b52d38383c0830b6"

BIN_DIR="/usr/local/bin"
SERVICE_USER="partycast"
DATA_DIR="/var/lib/partycast"
CONFIG_DIR="/etc/partycast"
# Overridable only so that tests can serve releases from a local directory;
# not PARTYCAST_*, which the server reads as configuration.
RELEASES="${INSTALLER_RELEASES:-https://github.com/${REPOSITORY}/releases/download}"
LIVEKIT_RELEASES="${INSTALLER_LIVEKIT_RELEASES:-https://github.com/livekit/livekit/releases/download}"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

version=""
livekit=yes
setup=yes
any_distribution=no
while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      [ "$#" -ge 2 ] || fail "--version needs a version, such as 0.3.0"
      version="${2#v}"
      shift 2
      ;;
    --no-livekit) livekit=no && shift ;;
    --no-setup) setup=no && shift ;;
    --any-distribution) any_distribution=yes && shift ;;
    -h | --help)
      sed -n '2,25p' "$0"
      exit 0
      ;;
    *) break ;;
  esac
done
# What remains in "$@" goes to `partycast-server setup`.

[ "$(id -u)" -eq 0 ] || fail "run it as root: sudo sh install.sh"
for tool in curl sha256sum tar install useradd id uname mktemp; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is missing; on Debian or Ubuntu: apt-get install -y curl ca-certificates tar passwd"
done

case "$(uname -m)" in
  x86_64 | amd64) arch="x86_64" livekit_arch="amd64" livekit_sha256="$LIVEKIT_SHA256_x86_64" ;;
  aarch64 | arm64) arch="aarch64" livekit_arch="arm64" livekit_sha256="$LIVEKIT_SHA256_aarch64" ;;
  *) fail "$(uname -m) is not supported; releases are built for x86_64 and aarch64" ;;
esac

# Supported: what the guide and the setup wizard are tested on. The binary is
# static, so others usually work too, with --any-distribution.
distribution="unknown"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091 # the host's own file
  distribution="$(. /etc/os-release && printf '%s %s' "${ID:-unknown}" "${VERSION_ID:-}")"
fi
case "$distribution" in
  "ubuntu 22.04" | "ubuntu 24.04" | "ubuntu 26.04" | "debian 12" | "debian 13" | fedora* | "rocky 9"* | "almalinux 9"* | "rhel 9"*) ;;
  *)
    [ "$any_distribution" = yes ] || fail "$distribution is not a supported distribution (Ubuntu 22.04+, Debian 12+, Fedora, RHEL 9 and its rebuilds); add --any-distribution to try anyway"
    say "Continuing on $distribution, which is not tested."
    ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT INT TERM

# Downloads $1 to the file $2 over HTTPS, following redirects.
fetch() {
  curl --proto '=https,file' --tlsv1.2 --fail --silent --show-error --location --retry 3 --output "$2" "$1" ||
    fail "cannot download $1"
}

# Prints the SHA-256 of the file $1.
digest() {
  sha256sum "$1" | cut -d ' ' -f 1
}

if [ -z "$version" ]; then
  fetch "https://api.github.com/repos/${REPOSITORY}/releases/latest" "$work/latest.json"
  version="$(sed -n 's/.*"tag_name": *"v\([0-9][0-9.]*\)".*/\1/p' "$work/latest.json" | head -n 1)"
fi
printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail "\"$version\" is not a release version like 0.3.0"

asset="partycast-server-${version}-linux-${arch}"
say "Downloading partycast-server ${version} for ${arch}…"
fetch "${RELEASES}/v${version}/${asset}" "$work/$asset"
fetch "${RELEASES}/v${version}/partycast-server-${version}.sha256" "$work/checksums"
expected="$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$work/checksums")"
actual="$(digest "$work/$asset")"
[ -n "$expected" ] || fail "the release's checksums do not list $asset; nothing was installed"
[ "$expected" = "$actual" ] || fail "the SHA-256 of $asset is $actual, but the release says $expected; refusing to install it"
say "Checksum verified: $actual"
chmod 0755 "$work/$asset"
reported="$("$work/$asset" --version 2>/dev/null || true)"
[ "$reported" = "partycast-server ${version}" ] || fail "the downloaded binary reports \"$reported\", not partycast-server ${version}"
if command -v gh >/dev/null 2>&1; then
  say "Optional provenance check: gh attestation verify $work/$asset --repo ${REPOSITORY}"
fi

# Installs the verified binary $1 as $BIN_DIR/$2, replacing the old one
# atomically, and keeps a different old partycast-server as .previous.
install_binary() {
  target="$BIN_DIR/$2"
  if [ "$2" = partycast-server ] && [ -x "$target" ] && ! cmp -s "$1" "$target"; then
    ln -f "$target" "$target.previous" 2>/dev/null || cp -p "$target" "$target.previous"
  fi
  install -m 0755 "$1" "$target.new"
  mv -f "$target.new" "$target"
}

install_binary "$work/$asset" partycast-server
say "Installed $BIN_DIR/partycast-server ${version}."

if [ "$livekit" = yes ]; then
  current="$("$BIN_DIR/livekit-server" --version 2>/dev/null || true)"
  case "$current" in
    *" ${LIVEKIT_VERSION}") say "livekit-server ${LIVEKIT_VERSION} is already installed." ;;
    *)
      archive="livekit_${LIVEKIT_VERSION}_linux_${livekit_arch}.tar.gz"
      say "Downloading livekit-server ${LIVEKIT_VERSION}, unmodified from upstream…"
      fetch "${LIVEKIT_RELEASES}/v${LIVEKIT_VERSION}/${archive}" "$work/$archive"
      actual="$(digest "$work/$archive")"
      [ "$actual" = "$livekit_sha256" ] || fail "the SHA-256 of $archive is $actual, not $livekit_sha256; refusing to install it"
      mkdir "$work/livekit"
      tar -xzf "$work/$archive" -C "$work/livekit" livekit-server
      install_binary "$work/livekit/livekit-server" livekit-server
      say "Installed $BIN_DIR/livekit-server ${LIVEKIT_VERSION} (checksum verified)."
      ;;
  esac
fi

if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  nologin="$(command -v nologin || printf '/usr/sbin/nologin')"
  useradd --system --user-group --home-dir "$DATA_DIR" --no-create-home --shell "$nologin" "$SERVICE_USER"
  say "Created the $SERVICE_USER system account."
fi
install -d -m 0700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$DATA_DIR"
install -d -m 0750 -o root -g "$SERVICE_USER" "$CONFIG_DIR"

if [ "$setup" = no ]; then
  say "Done. Next: sudo partycast-server setup"
  exit 0
fi
rm -rf "$work"
trap - EXIT INT TERM
say ""
# `curl … | sh` leaves no terminal on standard input; the wizard asks on the
# terminal itself.
if [ ! -t 0 ] && [ -r /dev/tty ] && (: </dev/tty) 2>/dev/null; then
  exec "$BIN_DIR/partycast-server" setup "$@" </dev/tty
fi
exec "$BIN_DIR/partycast-server" setup "$@"
