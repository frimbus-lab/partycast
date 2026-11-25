# shellcheck shell=bash
# Sourced by scripts that drive a release build of partycast-server.

# Builds the server and the protocol client, then starts the server on
# 127.0.0.1:$1 with a throwaway data directory. The server stops and the
# directory is removed when the calling script exits, whether or not it
# fails. Sets `server`, `client`, `origin`, `work`, `log` and `pid`.
# shellcheck disable=SC2034 # the variables are for the sourcing script
start_release_server() {
  local port="$1"
  cargo build --locked --release -p partycast-server --bin partycast-server --example protocol_client
  server=target/release/partycast-server
  client=target/release/examples/protocol_client
  origin="http://localhost:${port}"
  work="$(mktemp -d)"
  log="${work}/server.log"
  pid=""
  trap stop_release_server EXIT

  export PARTYCAST_LISTEN="127.0.0.1:${port}"
  export PARTYCAST_ORIGIN="${origin}"
  export PARTYCAST_DATA_DIR="${work}/data"
  export PARTYCAST_SERVER_NAME="${PARTYCAST_SERVER_NAME:-Test server}"

  "${server}" serve >"${log}" 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do
    if curl -fsS "${origin}/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 0.1
  done
  cat "${log}"
  return 1
}

stop_release_server() {
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
  rm -rf "${work}"
}
