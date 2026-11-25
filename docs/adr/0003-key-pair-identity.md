# 3. Key-pair identity with per-server derived keys

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

Joining must be effortless for non-technical people: no email, password or
external identity provider. Hosts must not need to run an identity provider,
which would be the most fragile and most maintained part of every
installation. TeamSpeak's key-pair model is proven, but it shares one identity
across servers and makes multiple devices hard.

## Decision

- Each device holds a random 32-byte master seed in OS-protected storage,
  used only in the Electron main process.
- For each server, the device derives an Ed25519 member key with HKDF-SHA256,
  using the server fingerprint as `info`. Servers therefore cannot correlate a
  person across communities.
- Servers have their own Ed25519 key. Invitation links carry its fingerprint,
  which clients pin on first contact.
- Authentication is a challenge–response exchange that binds both signatures
  to the server fingerprint and origin, followed by opaque, revocable session
  tokens.
- Access is granted by invitations (the default), a request queue, a server
  password or open mode. Linked devices and recovery are specified later (Phase
  5), but derivation is fixed now because changing it later would require a
  migration.

The normative definition is [`docs/spec/identity.md`](../spec/identity.md),
with shared test vectors.

## Consequences

- Hosts run no email or identity infrastructure.
- Losing every device without a recovery path loses the membership. Admin
  recovery links and recovery phrases (Phase 5) mitigate this.
- Ban evasion on open servers is cheap, as in TeamSpeak. Invitations are the
  default for that reason.
- An optional OIDC sign-in may be added after 1.0 without changing this
  default.
