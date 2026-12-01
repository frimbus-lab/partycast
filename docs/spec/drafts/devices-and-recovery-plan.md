# Phase 5 Plan: Devices and Recovery

**Status:** Proposal for review. Per ADR 0001 a plan does not belong in
`docs/`: this file and the rest of `docs/spec/drafts/` are removed before
anything merges. The plan moves to a tracking issue, and the draft
specification into the normative files.

The design is in ADRs [0029](../../adr/0029-linked-devices-are-separate-keys-on-each-server.md)
to [0035](../../adr/0035-the-server-password.md) and the draft
[`identity-devices.md`](identity-devices.md).

## 1. What already exists

| Phase 5 item                 | State on `main` (0.2.0)                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request to join              | **Built** as invitations that need approval: the `newMember` role and the welcome channel (ADR 0024). The `request` access mode in discovery ("anyone with the address may ask") is something else, and is **not enforced**: a server configured with it announces it and still requires an invitation. |
| Server password              | **Not built.** `AccessMode::Password` exists in `crates/protocol` and the configuration's `access` list accepts it, but sign-in never reads a password, and there is nowhere to store one. `open` is in the same state.                                                                                    |
| Several keys per member      | **Schema only.** `member_keys` maps many keys to a member, sessions belong to a key and cascade when it is deleted, bans record every key. No endpoint adds a key, and `member_keys` has no stable id.                                                                                                       |
| Device list and revocation   | **Not built.** No endpoint lists or deletes a key; no close code says a device was revoked.                                                                                                                                                                                                                 |
| Recovery phrase, admin links | **Not built.** Identity §4 reserves "a recovery phrase (a later specification)".                                                                                                                                                                                                                            |
| Moderation timeout           | **Not built**, and not a Phase 5 item; it is listed under Moderation for 1.0.                                                                                                                                                                                                                               |
| Desktop identity             | One seed per profile (`apps/desktop/src/main/identity.ts`), encrypted with `safeStorage`, stored unencrypted with a notice where Linux has no keyring; member keys derived per server (`member-keys.ts`); the registry of joined servers (`servers/registry.ts`). Seeds never reach the renderer.           |

## 2. Pull requests, in order

Each pull request is reviewable on its own and leaves `main` releasable:
features stay hidden until the discovery feature that announces them is on.
Sizes: S under 500 changed lines, M 500 to 1500, L above, tests included.

1. **Spec and reference implementations, part 1** (M). Merge the draft's §2,
   §3, §4, §7 and §8 into `identity.md` (or a v2, decision 7); add sibling
   keys, device ids, step-up messages, invitation codes, the phrase encoding,
   recovery keys, commitments and the recover message to `crates/identity`
   and `packages/identity`; generate `identity-devices-v1.json`; extend
   `vectors:check`. Adds `x25519-dalek`.
2. **Spec and reference implementations, part 2** (M). Pairing (§5) and
   sealing (§6, §7.5): codes, commitment, transcript, key schedule,
   comparison code, framing, HPKE seal and open; their vectors. Adds
   `chacha20poly1305` and `hpke` to the crate, and HPKE to the package.
3. **Server: devices and revocation** (L). Migration 0010 (all tables, so
   later pull requests need no migration); `member_keys` rebuilt with ids;
   `GET/PATCH/DELETE /me/devices`, moderator `GET/DELETE
   /members/{id}/devices`; step-up proofs; `device_revoked`, `last_device`;
   realtime `devicesUpdated` and close `4009`; voice tokens remember their
   key, the webhook refuses revoked ones, revocation removes the participant;
   bans include revoked keys; audit actions; `data.md`, `chat.md`,
   `realtime.md` and `openapi.json` updated; `protocol:generate`.
4. **Server: device invitations, pairing relay and sibling messages** (M).
   `POST /me/device-invitations`, `enroll` in sign-in with `key_in_use`;
   `POST /pairing` and the relay WebSocket with its limits; `/me/inbox` and
   the `inbox` event; discovery `identity.features` gains `devices`,
   `pairing` and `inbox`.
5. **Server: recovery** (M). `/me/recovery`, pending changes, snapshots,
   `POST /auth/recover`, admin removal; recovery links, `GET /r/<code>`
   landing page, `partycast-server recovery-link create`; features
   `recovery` and `recoveryLinks`.
6. **Server: password** (S). `server_secrets`, Argon2id, `join.password`,
   `password_incorrect`, limits and the two-hash cap, `/server/access`,
   `/server/password`, `partycast-server password set|remove`, discovery
   `access`; refuse to start with `request` or `open` configured until
   decision 6 is made. Adds `argon2`.
7. **Desktop main: device identity and the directory** (M). Sibling keys in
   `DeviceIdentity`; the sibling directory as a private file; step-up signing
   behind native confirmation dialogs; device list, rename and revoke through
   IPC, with the persistent revocation queue; the registry learns key ids.
8. **Desktop main: linking** (L). The relay client, the handshake and the
   comparison dialog, the bundle (registry, profile, settings export of ADR
   0011), redeeming every invitation, progress, `/link/` deep links,
   `key_in_use` handling; the guest's first-run path.
9. **Desktop main: sibling messages** (M). Posting and reading the inbox on
   every shared server, `serverJoined` with invitations, `serverLeft`,
   `deviceRevoked`, `directory`, `profile`, `recovery`; duplicate
   suppression.
10. **Desktop: recovery phrase** (L). The secure window (own partition and
    origin, no network, its own preload); create, confirm three words,
    commit on every server and on servers joined later, write snapshots;
    recover from phrase plus one address or invitation link; offer a new
    phrase after recovery; `/r/` deep links for admin recovery links.
11. **Renderer: User Settings** (M). Devices (list, rename, revoke, link with
    QR code and short code, pending servers), the guest's "Link to an
    existing device" first-run screen, Advanced → Identity → Recovery phrase
    (builds on the Advanced identity section of open pull request #40), the
    nudges of ADR 0033; English and Brazilian Portuguese.
12. **Renderer: Server settings** (M). Members → a member's devices, revoke,
    remove phrase, create recovery link with the activity warning; Access →
    password and role; recovery links list; audit log labels (builds on the
    full-page Server settings of open pull request #38). The join form
    offers a password where `access` lists it.
13. **End-to-end tests** (M). Two profiles with `--user-data-dir` against a
    release server: link two devices across two servers, one of them stopped
    and started later; join a third server on one and see it on the other;
    revoke, including from a moderator; recover with the phrase on a fresh
    profile; recover with an admin link, including the host's command line
    for a lone owner; join with the password, wrong password and rate limit;
    a 0.2.0 client against the new server. This meets the exit criterion
    "all recovery paths are covered by end-to-end tests".

Pull requests 3 to 6 can proceed in parallel after 1 and 2; 7 to 12 depend
on the server pieces they call. `mise run test:api` and `mise run
mutants:rust` run for 3 to 6, which change endpoints and core logic.

## 3. Decisions for the owner

1. **Device model.** Separate keys per device, enrolled on each server
   (recommended, ADR 0029), or one seed copied to every device? The copied
   seed needs no server change and syncs later joins for free, but gives no
   device list, no per-device revocation and no moderator revocation, all of
   which the roadmap lists.
2. **Synchronizing devices after linking in Phase 5.** Recommended
   (ADR 0032). Without it, Phase 5 is two pull requests shorter, and a
   server joined on one device appears on the others only when the person
   links again.
3. **Who outranks whom.** Any device may revoke any other, and the phrase
   outranks devices, with a seven-day wait to replace a phrase without the
   old one (recommended, ADR 0031 and 0033). The alternative, a single
   primary device, avoids revocation races but makes losing that device as
   bad as losing all.
4. **What the phrase restores.** Identity and the list of servers, from the
   phrase plus one server's address, using sealed snapshots (recommended,
   ADR 0033). Identity only costs less, but the person must remember every
   server.
5. **Admin recovery links.** Same member, other devices signed out by
   default, admins for lower ranks and owners for anyone, no waiting period
   (recommended, ADR 0034). A waiting period would protect against a
   persuasive stranger only when the real person still has a working device.
6. **The `request` and `open` access modes.** Recommended: implement
   `request` in pull request 6 as joining without an invitation as a
   `newMember`, which is the password path without a password, and keep
   refusing `open` until someone needs it. The alternative is to remove both
   from the protocol enum, which is additive-safe only because no server
   enforces them today.
7. **Spec version.** Publish the additions as identity specification version
   1 with a second vector file (recommended: no derivation or existing
   vector changes, and AGENTS.md's "vector diff" rule is about changed
   values). Numbering them version 2 signals the scope of the change, at the
   cost of implying a break that is not there.
