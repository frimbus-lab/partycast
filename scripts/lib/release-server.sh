# shellcheck shell=bash disable=SC2034 # the variables are for the sourcing script
# Helpers for scripts that drive a release build of partycast-server, such as
# smoke.sh and api-contract.sh. Source this file from the repository root,
# then:
#
#   build_watch_page               # build apps/watch and export WATCH_PAGE_DIST,
#                                  # so the server built next embeds the real
#                                  # watch page, as a release does (needs pnpm)
#   start_release_server           # build, start on a free loopback port, and
#                                  # wait until healthy
#   start_release_server "${port}" # or on a port the script already chose
#   build_protocol_client          # or: only build the client, setting `client`
#
# RELEASE_SERVER_BIN and PROTOCOL_CLIENT_BIN name a server and a client built
# earlier, to run instead of building this tree's: CI builds them once for
# every job that drives them (scripts/ci-server.sh). Unset, each script builds
# its own. Neither name is PARTYCAST_*, which the server would read as
# configuration.
#
# start_release_server sets these variables for the calling script:
#   server  absolute path of the partycast-server binary
#   client  absolute path of the protocol_client example (`--print-token <link>`)
#   port    the port it listens on
#   origin  http://localhost:<port>, also exported as PARTYCAST_ORIGIN
#   work    a temporary directory, removed on exit; the data dir is work/data
#   log     the server's log file, inside work
#   pid     the server's process id
# It exports PARTYCAST_LISTEN, PARTYCAST_ORIGIN, PARTYCAST_DATA_DIR and
# PARTYCAST_UPDATE_CHECK=false, so `"${server}" invite create` acts on the
# running server. The server stops
# and the directory is removed when the calling script exits, whether or not
# it fails. Set PARTYCAST_SERVER_NAME first to name the community.

# Prints a loopback port that nothing is listening on, from 10000 up to the
# lower of 30000 and the ephemeral range. The kernel gives outgoing connections
# their local ports from the ephemeral range (Linux: 32768 and up; macOS and
# Windows: 49152 and up), so a port chosen there could be taken by one of them
# before the server binds it. From 30000, a PartyCast host relays TURN
# (docs/architecture.md), and voice tests bind LiveKit's media port publicly.
# 10080 is skipped: the Fetch standard lists it as a bad port, so Node's fetch
# ("bad port") and the desktop app (Chromium's net::ERR_UNSAFE_PORT) refuse to
# reach a server there (issue #83).
free_port() {
  local port limit=30000 ephemeral
  if [ -r /proc/sys/net/ipv4/ip_local_port_range ]; then
    read -r ephemeral _ </proc/sys/net/ipv4/ip_local_port_range
    # A range moved below 11000 would leave no room; keep 30000 then.
    if [ "${ephemeral}" -lt "${limit}" ] && [ "${ephemeral}" -gt 11000 ]; then
      limit="${ephemeral}"
    fi
  fi
  for _ in $(seq 1 50); do
    port=$((10000 + RANDOM % (limit - 10000)))
    [ "${port}" -ne 10080 ] || continue
    # Connecting succeeds only if something already listens there.
    if ! (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null; then
      echo "${port}"
      return 0
    fi
  done
  echo "no free loopback port found" >&2
  return 1
}

# Prints `count` different free loopback ports, one per line, for a script that
# hands out several before anything binds them: free_port alone could pick the
# same port twice.
free_ports() {
  local count="$1" port
  local -a ports=()
  while [ "${#ports[@]}" -lt "${count}" ]; do
    port="$(free_port)" || return 1
    [[ " ${ports[*]-} " == *" ${port} "* ]] || ports+=("${port}")
  done
  printf '%s\n' "${ports[@]}"
}

# Builds the watch page and points the server's build at it (apps/server/build.rs).
# WATCH_PAGE_DIST is not PARTYCAST_*, which the server would read as configuration.
# Does nothing for a server built earlier (RELEASE_SERVER_BIN), which nothing
# can be embedded in any more: name one that was built with the page.
build_watch_page() {
  if [ -n "${RELEASE_SERVER_BIN:-}" ]; then return 0; fi
  pnpm --filter @partycast/watch build
  export WATCH_PAGE_DIST="${PWD}/apps/watch/dist"
}

# Builds the server alone, so that it has exactly the features of a release,
# and then the protocol client, whose dev-dependencies enable test features.
build_release_server() {
  build_server_binary
  build_protocol_client
}

# Builds only the server and sets `server`, or sets it to RELEASE_SERVER_BIN.
build_server_binary() {
  if [ -n "${RELEASE_SERVER_BIN:-}" ]; then
    server="$(prebuilt RELEASE_SERVER_BIN)" || return 1
    return 0
  fi
  cargo build --locked --release -p partycast-server --bin partycast-server
  server="${PWD}/target/release/partycast-server"
}

# Builds only the protocol client and sets `client`, or sets it to
# PROTOCOL_CLIENT_BIN, for a script whose server runs elsewhere, such as
# test-image.sh's container.
build_protocol_client() {
  if [ -n "${PROTOCOL_CLIENT_BIN:-}" ]; then
    client="$(prebuilt PROTOCOL_CLIENT_BIN)" || return 1
    return 0
  fi
  cargo build --locked --release -p partycast-server --example protocol_client
  client="${PWD}/target/release/examples/protocol_client"
}

# Prints the absolute path of the binary that the variable named `$1` holds,
# or fails if that is not a file this user can run.
prebuilt() {
  local path="${!1}"
  if [ ! -f "${path}" ] || [ ! -x "${path}" ]; then
    echo "$1=${path} is not an executable file" >&2
    return 1
  fi
  case "${path}" in
    /*) echo "${path}" ;;
    *) echo "${PWD}/${path}" ;;
  esac
}

# Starts the server on the port given, or on one free_port picks. A picked port
# can still be taken between the check and the server binding it; the server
# then exits with "Address already in use" and another port is picked. A port
# the caller gives is not changed, since it may be known elsewhere already,
# such as in LiveKit's webhook URL.
start_release_server() {
  local tries=1
  build_release_server
  work="$(mktemp -d)"
  log="${work}/server.log"
  pid=""
  trap stop_release_server EXIT
  export PARTYCAST_DATA_DIR="${work}/data"
  export PARTYCAST_SERVER_NAME="${PARTYCAST_SERVER_NAME:-Test server}"
  # Tests must not depend on reaching GitHub.
  export PARTYCAST_UPDATE_CHECK=false

  until serve_on "${1:-$(free_port)}"; do
    if [ -n "${1:-}" ] || [ "${tries}" -ge 5 ] || ! port_was_taken; then
      return 1
    fi
    echo "port ${port} was taken before the server bound it; trying another" >&2
    tries=$((tries + 1))
    rm -rf "${PARTYCAST_DATA_DIR}"
  done
}

# Starts the server on `port` and waits until it is healthy.
serve_on() {
  port="$1"
  origin="http://localhost:${port}"
  export PARTYCAST_LISTEN="127.0.0.1:${port}"
  export PARTYCAST_ORIGIN="${origin}"
  "${server}" serve >"${log}" 2>&1 &
  pid=$!
  wait_until_healthy
}

# Whether the server just exited because another process holds its port.
port_was_taken() {
  ! kill -0 "${pid}" 2>/dev/null && grep -q "Address already in use" "${log}"
}

# Waits for /healthz, failing at once with the log if the server exits.
wait_until_healthy() {
  for _ in $(seq 1 100); do
    if ! kill -0 "${pid}" 2>/dev/null; then
      echo "partycast-server exited during startup:" >&2
      cat "${log}" >&2
      return 1
    fi
    # One probe at a time, each short: whatever holds a taken port may accept
    # the connection and never answer, and the loop must still see the exit.
    if curl -fsS --max-time 1 "${origin}/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 0.1
  done
  echo "partycast-server did not become healthy within 10 seconds:" >&2
  cat "${log}" >&2
  return 1
}

# Stops the server a test may have started again in its place: the one the file
# `${work}/server.pid` names, if the calling script keeps it there.
stop_current_server() {
  if [ -n "${work:-}" ] && [ -f "${work}/server.pid" ]; then
    pid="$(cat "${work}/server.pid")"
  fi
  stop_release_server
}

stop_release_server() {
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
  rm -rf "${work}"
}
