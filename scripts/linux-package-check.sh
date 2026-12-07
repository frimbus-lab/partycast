#!/usr/bin/env bash
# Runs as root inside a disposable container (scripts/linux-package-test.sh): installs
# one PartyCast package with its required dependencies only, checks what it installed,
# starts the app under Xvfb, then removes it and checks that nothing is left behind.
#
# Usage: linux-package-check.sh <deb|rpm|pacman> <package file>
set -euo pipefail

format="$1"
file="$2"
app=/opt/PartyCast
log=/tmp/partycast-start.log

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# The distribution's package manager, without recommended or optional packages, so a
# missing hard dependency shows.
pm_prepare() {
  case "${format}" in
    # A mirror that cannot be reached fails here, not as "held broken packages" later.
    deb) apt-get update -qq --error-on=any ;;
    rpm) dnf -y -q makecache ;;
    pacman) pacman -Syu --noconfirm --needed >/dev/null ;;
    *) fail "unknown format ${format}" ;;
  esac
}
pm_install_app() {
  case "${format}" in
    deb) DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${file}" ;;
    rpm) dnf install -y -q --setopt=install_weak_deps=False "${file}" ;;
    pacman) pacman -U --noconfirm "${file}" ;;
    *) fail "unknown format ${format}" ;;
  esac
}
# Installing the same version again runs the scripts the way an upgrade does.
pm_reinstall_app() {
  case "${format}" in
    deb) DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends --reinstall "${file}" ;;
    rpm) dnf reinstall -y -q "${file}" ;;
    pacman) pacman -U --noconfirm "${file}" ;;
    *) fail "unknown format ${format}" ;;
  esac
}
pm_remove_app() {
  case "${format}" in
    deb) DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq partycast ;;
    rpm) dnf remove -y -q partycast ;;
    pacman) pacman -Rns --noconfirm partycast ;;
    *) fail "unknown format ${format}" ;;
  esac
}
# Xvfb, desktop-file-utils (desktop-file-validate, update-desktop-database) and a user.
pm_install_tools() {
  case "${format}" in
    deb) DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends xvfb xauth desktop-file-utils procps ;;
    rpm) dnf install -y -q --setopt=install_weak_deps=False /usr/bin/xvfb-run /usr/bin/xauth /usr/sbin/runuser desktop-file-utils procps-ng shadow-utils ;;
    pacman) pacman -S --noconfirm --needed xorg-server-xvfb xorg-xauth desktop-file-utils procps-ng >/dev/null ;;
    *) fail "unknown format ${format}" ;;
  esac
}

# Every library the executables link resolves.
check_libraries() {
  local binary missing
  for binary in "${app}/partycast" "${app}/chrome_crashpad_handler" "${app}/libffmpeg.so"; do
    missing="$(ldd "${binary}" | grep 'not found' || true)"
    [ -z "${missing}" ] || fail "${binary} is missing libraries:\n${missing}"
  done
  echo "Every linked library resolves."
}

check_files() {
  [ -x "${app}/partycast" ] || fail "${app}/partycast is missing"
  [ "$(readlink -f /usr/bin/partycast)" = "${app}/partycast" ] || fail "/usr/bin/partycast does not lead to ${app}/partycast"
  [ "$(cat "${app}/resources/package-type")" = "${format}" ] || fail "resources/package-type is not ${format}"
  grep -q '^owner: frimbus-lab$' "${app}/resources/app-update.yml" || fail "app-update.yml does not name the release feed"
  for license in LICENSE.txt NOTICE.txt THIRD_PARTY_NOTICES.txt figtree-OFL.txt selfie-segmenter-NOTICE.txt; do
    [ -s "${app}/resources/licenses/${license}" ] || fail "licenses/${license} is missing"
  done
  # Background blur's model and WebAssembly ship in app.asar, whose header names them (ADR 0037).
  for asset in selfie_segmenter_landscape- vision_wasm_module_internal-; do
    grep -a -q "${asset}" "${app}/resources/app.asar" || fail "app.asar has no ${asset}*"
  done
  for size in 16 24 32 48 64 128 256 512; do
    [ -f "/usr/share/icons/hicolor/${size}x${size}/apps/partycast.png" ] || fail "no ${size}x${size} icon"
  done
  local entry=/usr/share/applications/partycast.desktop
  [ -f "${entry}" ] || fail "${entry} is missing"
  grep -q '^MimeType=.*x-scheme-handler/partycast;' "${entry}" || fail "the desktop entry does not handle partycast:// links"
  grep -q '^Exec=/opt/PartyCast/partycast %U$' "${entry}" || fail "unexpected Exec line in the desktop entry"
  # The sandbox helper is root's, and setuid only where user namespaces are unavailable.
  local mode
  mode="$(stat -c '%U %a' "${app}/chrome-sandbox")"
  case "${mode}" in
    "root 4755" | "root 755") echo "chrome-sandbox: ${mode}" ;;
    *) fail "chrome-sandbox is ${mode}" ;;
  esac
  echo "The package's files are in place."
}

check_registration() {
  desktop-file-validate /usr/share/applications/partycast.desktop
  grep -q '^x-scheme-handler/partycast=.*partycast.desktop' /usr/share/applications/mimeinfo.cache ||
    fail "partycast:// is not registered in mimeinfo.cache"
  echo "The desktop entry validates and handles partycast:// links."
}

# A new, empty profile directory the tester owns, so no launch sees what an earlier
# one left behind.
new_profile() {
  local profile
  profile="$(mktemp -d /tmp/profile.XXXXXX)"
  chown tester: "${profile}"
  echo "${profile}"
}

# True once the tester user has no process left, polling for at most `seconds`.
tester_gone_within() {
  local seconds="$1" _
  for _ in $(seq $((seconds * 4))); do
    pgrep -u tester >/dev/null || return 0
    sleep 0.25
  done
  ! pgrep -u tester >/dev/null
}

# Stops every process of the tester user and returns only once none is left:
# SIGTERM, then SIGKILL if any outlives a bounded wait. Signals return before the
# processes exit, and an Electron app still writing to its profile would race the
# next launch.
stop_tester() {
  pkill -u tester || true
  tester_gone_within 15 && return 0
  echo "The tester's processes outlived SIGTERM; sending SIGKILL." >&2
  pkill -KILL -u tester || true
  tester_gone_within 15 && return 0
  ps -o pid,stat,args -u tester >&2 || true
  fail "the tester user still has processes after SIGKILL"
}

# Starts `command` as an unprivileged user under Xvfb for a while; it must still be
# running, say how it updates, and report no missing library. The container blocks the
# user namespaces Chromium's sandbox needs, so it runs without it here.
check_start() {
  local expected="$1" profile pid
  shift
  profile="$(new_profile)"
  rm -f "${log}"
  runuser -u tester -- bash -c "cd /tmp && exec xvfb-run -a $* --no-sandbox --user-data-dir=${profile}" >"${log}" 2>&1 &
  pid=$!
  sleep 20
  if ! kill -0 "${pid}" 2>/dev/null; then
    cat "${log}" >&2
    fail "$* exited during start"
  fi
  stop_tester
  wait "${pid}" || true
  grep -q 'error while loading shared libraries' "${log}" && fail "a library is missing: $(cat "${log}")"
  grep -q "^Install mode: ${expected}$" "${log}" || {
    cat "${log}" >&2
    fail "$* did not report the install mode ${expected}"
  }
  echo "$* started; it reports the install mode ${expected}."
}

# The installed app refuses each of a sample of Chromium's switches that would bypass
# the screen-capture gate (apps/desktop/src/main/capture-switches.ts, issue #5): read
# in the browser process, copied to child processes, and given with a value. It must
# exit with an error naming the switch instead of starting.
check_refuses_capture_switches() {
  local switch status profile
  for switch in use-fake-ui-for-media-stream use-fake-device-for-media-stream=device-count=2 \
    auto-accept-camera-and-microphone-capture; do
    profile="$(new_profile)"
    rm -f "${log}"
    status=0
    runuser -u tester -- bash -c "cd /tmp && exec timeout 60 xvfb-run -a $* --no-sandbox --user-data-dir=${profile} --${switch}" >"${log}" 2>&1 || status=$?
    stop_tester
    if [ "${status}" -eq 0 ] || [ "${status}" -eq 124 ]; then
      cat "${log}" >&2
      fail "$* started with --${switch} (exit ${status})"
    fi
    grep -q "does not start with --${switch%%=*}:" "${log}" || {
      cat "${log}" >&2
      fail "$* did not name --${switch%%=*} when it refused it"
    }
  done
  echo "$* refuses the switches that bypass the capture gate."
}

# Everything on the file system, apart from caches, logs and package databases.
snapshot() {
  find / -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /tmp -o -path /run \
    -o -path /var/cache -o -path /var/log -o -path /var/lib/apt -o -path /var/lib/dpkg \
    -o -path /var/lib/rpm -o -path /usr/lib/sysimage/rpm -o -path /var/lib/dnf \
    -o -path /var/lib/pacman -o -path /home \) -prune -o -print | LC_ALL=C sort
}

distro="$(sed -n 's/^PRETTY_NAME="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' /etc/os-release)"
echo "== ${format}: ${distro}"
pm_prepare
pm_install_app
check_files
check_libraries

# Again with the test tools installed, so the scripts refresh the desktop database.
pm_install_tools
useradd --create-home tester
# Log the tester in once before the snapshot: a login's own bookkeeping is the
# distribution's, not the package's. Arch's runuser session runs pam_lastlog2
# (system-login), which creates /var/lib/lastlog/lastlog2.db on the first login.
runuser -u tester -- true
pm_remove_app
before="$(snapshot)"
pm_install_app
check_files
check_registration
pm_reinstall_app
check_files
check_registration
check_start package /usr/bin/partycast
check_refuses_capture_switches /usr/bin/partycast

# The AppImage, beside the deb, still updates itself.
if [ "${format}" = deb ] && [ -f /dist/PartyCast-x86_64.AppImage ]; then
  cp /dist/PartyCast-x86_64.AppImage /tmp/
  chmod 0755 /tmp/PartyCast-x86_64.AppImage
  check_start automatic env APPIMAGE_EXTRACT_AND_RUN=1 /tmp/PartyCast-x86_64.AppImage
fi

pm_remove_app
after="$(snapshot)"
if [ "${before}" != "${after}" ]; then
  # comm is in coreutils, which every image has; Arch's has no diff.
  echo "Paths that removing the package added (+) or took away (-):" >&2
  LC_ALL=C comm -3 <(echo "${before}") <(echo "${after}") |
    sed -e 's/^\t/+ /' -e 't' -e 's/^/- /' >&2
  fail "removing the package left files behind"
fi
for path in "${app}" /usr/bin/partycast /etc/apparmor.d/partycast /usr/share/applications/partycast.desktop; do
  if [ -e "${path}" ] || [ -L "${path}" ]; then
    find "${path}" -maxdepth 3 >&2 || true
    fail "${path} is still there"
  fi
done
if grep -q partycast /usr/share/applications/mimeinfo.cache 2>/dev/null; then
  fail "mimeinfo.cache still names partycast.desktop"
fi
echo "Removing it left nothing behind."
echo "PASS: ${format} on ${distro}"
