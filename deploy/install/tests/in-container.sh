#!/bin/sh
# Runs inside a disposable container (scripts/test-install.sh): installs with
# install.sh from a local stand-in release, runs setup's steps, starts the
# server by hand (there is no systemd), and checks it with doctor.
set -eu

say() { printf '\n--- %s\n' "$*"; }
fail() {
  printf 'FAILED: %s\n' "$*" >&2
  exit 1
}

# In a subshell: /etc/os-release sets VERSION too.
# shellcheck disable=SC1091 # the container's own file
ID="$(. /etc/os-release && printf '%s' "$ID")"
say "Preparing ${ID}"
case "$ID" in
  ubuntu | debian)
    apt-get update -qq >/dev/null
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates systemd >/dev/null
    ;;
  fedora) dnf install -y -q curl tar shadow-utils util-linux systemd >/dev/null 2>&1 ;;
  *) fail "no preparation for $ID" ;;
esac

say "A tampered binary is refused, and nothing is installed"
mkdir -p /tmp/tampered
cp -r /src/target/install-test/. /tmp/tampered/
printf 'x' >>"/tmp/tampered/v${VERSION}/partycast-server-${VERSION}-linux-x86_64"
if INSTALLER_RELEASES=file:///tmp/tampered sh /src/deploy/install/install.sh --version "$VERSION" --no-setup 2>/tmp/refusal; then
  fail "install.sh accepted a binary that does not match its checksum"
fi
cat /tmp/refusal
grep -q "refusing to install" /tmp/refusal || fail "no refusal message"
[ ! -e /usr/local/bin/partycast-server ] || fail "a binary was installed anyway"

voice=true
tls=acme
livekit=""
if [ "$ID" = debian ]; then
  voice=false tls=proxy livekit="--no-livekit"
fi

say "install.sh, then setup --yes (tls=$tls, voice=$voice) without the steps that need systemd"
# shellcheck disable=SC2086 # $livekit is one option or nothing
sh /src/deploy/install/install.sh --version "$VERSION" $livekit --yes \
  --hostname chat.example.com --server-name "Container test" --tls "$tls" --proxy local \
  --voice "$voice" --backups true --skip health,invite | tee /tmp/setup.log
id partycast
[ "$(stat -c '%U %a' /var/lib/partycast)" = "partycast 700" ] || fail "data directory owner or mode"
[ "$(stat -c '%U:%G %a' /etc/partycast/partycast.toml)" = "root:partycast 640" ] || fail "configuration owner or mode"
grep -q "systemd does not manage this machine" /tmp/setup.log || fail "no word about systemd"
if grep -q "$(cat /etc/partycast/backup-passphrase)" /tmp/setup.log; then
  fail "unattended output showed the passphrase"
fi
cat /etc/partycast/partycast.toml

say "The unit setup writes passes systemd-analyze verify"
partycast-server setup --yes --hostname chat.example.com --server-name "Container test" \
  --tls "$tls" --proxy local --voice "$voice" --print-unit >/tmp/partycast-server.service
cat /tmp/partycast-server.service
systemd-analyze verify /tmp/partycast-server.service

say "Running setup again changes nothing"
partycast-server setup --yes --hostname chat.example.com --server-name "Container test" \
  --tls "$tls" --proxy local --voice "$voice" --backups true --only directories,backups,config | tee /tmp/again.log
grep -q "is up to date" /tmp/again.log || fail "the configuration was rewritten"

say "Starting the server as partycast (on 8443 instead of 443: no CAP_NET_BIND_SERVICE here)"
if [ "$tls" = acme ]; then
  PARTYCAST_TLS__LISTEN=127.0.0.1:8443 runuser -u partycast -- partycast-server serve >/tmp/serve.log 2>&1 &
else
  runuser -u partycast -- partycast-server serve >/tmp/serve.log 2>&1 &
fi
partycast-server setup --yes --hostname chat.example.com --server-name "Container test" \
  --tls proxy --voice "$voice" --only health | tee /tmp/health.log
grep -q "The server is running" /tmp/health.log || { cat /tmp/serve.log; fail "not healthy"; }

say "doctor --offline, as root (it checks the database as partycast)"
doctor_status=0
partycast-server doctor --offline || doctor_status=$?
[ -z "$(find /var/lib/partycast -user root)" ] || fail "doctor left root-owned files in the data directory"
partycast-server doctor --offline --json >/tmp/doctor.json || true
for check in config permissions database backups; do
  grep -A1 "\"check\": \"$check\"" /tmp/doctor.json | grep -q '"status": "pass"\|"status": "warn"' || fail "doctor's $check check"
done
if [ "$voice" = true ]; then
  grep -A1 '"check": "livekit"' /tmp/doctor.json | grep -q '"status": "pass"' || { cat /tmp/serve.log; fail "LiveKit is not healthy"; }
  grep -A1 '"check": "turn"' /tmp/doctor.json | grep -q '"status": "pass"' || fail "TURN did not answer STUN"
fi
echo "doctor exited $doctor_status (the certificate cannot be obtained here)"

say "The owner invitation, with its QR code"
partycast-server setup --yes --hostname chat.example.com --server-name "Container test" \
  --tls "$tls" --proxy local --voice "$voice" --only invite | tee /tmp/invite.log
grep -q "https://chat.example.com/" /tmp/invite.log || fail "no invitation link"
[ -z "$(find /var/lib/partycast -user root)" ] || fail "the invitation left root-owned files"
say "passed"
