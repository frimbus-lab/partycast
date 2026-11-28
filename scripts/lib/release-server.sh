# shellcheck shell=bash disable=SC2034 # the variables are for the sourcing script
# Helpers for scripts that drive a release build of partycast-server, such as
# smoke.sh and api-contract.sh. Source this file from the repository root,
# then:
#
#   port="$(free_port)"            # a free loopback port
#   start_release_server "${port}" # build, start, and wait until healthy
#   build_protocol_client          # or: only build the client, setting `client`
#
# start_release_server sets these variables for the calling script:
#   server  path of the partycast-server binary
#   client  path of the protocol_client example (`--print-token <link>`)
#   origin  http://localhost:<port>, also exported as PARTYCAST_ORIGIN
#   work    a temporary directory, removed on exit; the data dir is work/data
#   log     the server's log file, inside work
#   pid     the server's process id
# It exports PARTYCAST_LISTEN, PARTYCAST_ORIGIN, PARTYCAST_DATA_DIR and
# PARTYCAST_UPDATE_CHECK=false, so `"${server}" invite create` acts on the
# running server. The server stops
# and the directory is removed when the calling script exits, whether or not
# it fails. Set PARTYCAST_SERVER_NAME first to name the community.

# Prints a loopback port that nothing is listening on.
free_port() {
  local port
  for _ in $(seq 1 50); do
    port=$((20000 + RANDOM % 40000))
    # Connecting succeeds only if something already listens there.
    if ! (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null; then
      echo "${port}"
      return 0
    fi
  done
  echo "no free loopback port found" >&2
  return 1
}

# Builds the server alone, so that it has exactly the features of a release,
# and then the protocol client, whose dev-dependencies enable test features.
build_release_server() {
  cargo build --locked --release -p partycast-server --bin partycast-server
  server=target/release/partycast-server
  build_protocol_client
}

# Builds only the protocol client and sets `client`, for a script whose server
# runs elsewhere, such as test-image.sh's container.
build_protocol_client() {
  cargo build --locked --release -p partycast-server --example protocol_client
  client=target/release/examples/protocol_client
}

start_release_server() {
  local port="$1"
  build_release_server
  origin="http://localhost:${port}"
  work="$(mktemp -d)"
  log="${work}/server.log"
  pid=""
  trap stop_release_server EXIT

  export PARTYCAST_LISTEN="127.0.0.1:${port}"
  export PARTYCAST_ORIGIN="${origin}"
  export PARTYCAST_DATA_DIR="${work}/data"
  export PARTYCAST_SERVER_NAME="${PARTYCAST_SERVER_NAME:-Test server}"
  # Tests must not depend on reaching GitHub.
  export PARTYCAST_UPDATE_CHECK=false

  "${server}" serve >"${log}" 2>&1 &
  pid=$!
  wait_until_healthy
}

# Waits for /healthz, failing at once with the log if the server exits.
wait_until_healthy() {
  for _ in $(seq 1 100); do
    if ! kill -0 "${pid}" 2>/dev/null; then
      echo "partycast-server exited during startup:" >&2
      cat "${log}" >&2
      return 1
    fi
    if curl -fsS "${origin}/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 0.1
  done
  echo "partycast-server did not become healthy within 10 seconds:" >&2
  cat "${log}" >&2
  return 1
}

stop_release_server() {
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
  rm -rf "${work}"
}
