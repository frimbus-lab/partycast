# 17. Trusted proxies for client addresses

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

Rate limits, including the sign-in limits that bound the store of pending
challenges, count requests per client address. Behind a reverse proxy the
connection comes from the proxy, so the client's address has to come from a
header the proxy sets.

Until now the server believed the configured header whenever the connection
came from a loopback, private or link-local address. Behind a CDN and a
reverse proxy, such as Cloudflare in front of Traefik, a client that reached
the proxy directly could write `CF-Connecting-IP` itself; the proxy passed
it on from a private address, and the server believed it. That client could
evade rate limits and fill the challenge store, locking members out of
signing in. Docker's userland proxy can also make outside clients appear to
come from a bridge's private gateway.

A header that each proxy appends to, `X-Forwarded-For`, can be checked: the
entries a proxy appended are on the right, and anything a client wrote is to
their left. A header that names one address, such as `CF-Connecting-IP`,
cannot; it is only as good as whoever sent it.

## Decision

- `trusted_proxies` lists the peers whose headers are believed, as CIDR
  ranges, addresses and the presets `loopback`, `private` and `cloudflare`.
  From any other peer the connection's address is the client.
- From a trusted peer, the server walks `X-Forwarded-For` from the right,
  past every trusted address, to the first one that is not trusted. That
  address handed the request to the trusted proxies, and it is the client.
  An entry that does not parse ends the walk.
- A header other than `X-Forwarded-For` replaces that address only when the
  address is in `client_ip_header_sources`, such as `cloudflare`. Such a
  header cannot be configured without sources, and sources cannot be given
  for `X-Forwarded-For`; the server refuses to start otherwise.
- `trusted_proxies` defaults to `private`: loopback, RFC 1918 and unique
  local addresses. That is where a proxy in front of a container runs, and
  every documented deployment works unchanged. Link-local addresses, which
  the old rule trusted, are left out: no documented proxy setup uses them,
  and they are where cloud metadata services live.
- An empty `trusted_proxies` or `client_ip_header_sources` is an error, so
  an empty variable cannot quietly change who is trusted.
- The `cloudflare` preset ships Cloudflare's published ranges, with their
  source and date in the code; they are compared with the published list
  before each release.

## Consequences

- The private default no longer lets a client choose its address. With
  `X-Forwarded-For` the walk stops at the address the proxy appended; with a
  CDN header, at the address the proxy saw unless that is the CDN. A client
  that bypasses the CDN is counted under its own address. What the default
  still trusts is any host on the private networks that can reach port 8480
  directly, which the deployment guide already forbids; hosts that share the
  network with other tenants narrow `trusted_proxies`.
- This holds only if the reverse proxy drops `X-Forwarded-For` from
  everyone but the CDN. A proxy that trusts forwarded headers from private
  addresses, or from everyone, lets a client that reaches it through
  Docker's gateway, itself inside `private`, write a CDN address into the
  chain; the deployment guide says so.
- A CDN's ranges prove that a request crossed the CDN, not that it came
  through the host's own zone. A Worker on anyone's account that fetches
  the origin directly chooses `CF-Connecting-IP` and still comes from an
  edge address, so it can still evade limits. The server cannot tell such
  requests apart; the deployment guide tells hosts to lock the origin to
  their zone with Authenticated Origin Pulls and a per-zone certificate, or
  a Cloudflare Tunnel. A firewall that admits only Cloudflare's addresses
  stops direct clients, not other zones.
- A loopback-only default was rejected: containers see their proxy at a
  private address, so it would have broken every container deployment, and
  its failure, one limit shared by everyone, would have been a denial of
  service of its own.
- A server configured with only `CF-Connecting-IP`, as before, refuses to
  start until `client_ip_header_sources` is set. This is deliberate: the old
  configuration was the weakness.
- Requests whose proxy did not append `X-Forwarded-For`, or whose last hop is
  a trusted gateway rather than the CDN, are counted under that address.
  They share a limit rather than being able to forge one.
- The `cloudflare` preset can fall behind Cloudflare's list. A new Cloudflare
  range then gets the edge's address, and a shared limit, until a release
  updates the preset; listing the range in `client_ip_header_sources`
  works meanwhile.
