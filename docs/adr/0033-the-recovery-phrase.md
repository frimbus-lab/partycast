# 33. The recovery phrase

- **Status:** Accepted
- **Date:** 2026-12-02
- **Extends:** [ADR 0008](0008-desktop-security-baseline.md): the phrase is
  shown and typed in a separate window that never loads server content.
  Identity §4 already allows "a recovery phrase (a later specification)".

## Context

A person who loses every device loses every membership (ADR 0003). A phrase
written on paper should bring them back on every server, without making
joining harder (Principle 1): it cannot be a step before first use.

With one seed per device
([ADR 0029](0029-linked-devices-are-separate-keys-on-each-server.md)), a
phrase cannot simply be a device's seed: it must be its own key, enrolled on
each server. But a device should not hold the phrase's secret, or a stolen
device would hold the phrase too, and devices must still enroll it on
servers joined after the phrase was written down.

## Decision

- **Encoding:** 12 words from the BIP-39 English list: 128 random bits and a
  4-bit SHA-256 checksum, as BIP-39 encodes entropy. Only the encoding is
  BIP-39; PartyCast derives its keys with HKDF, not BIP-39's PBKDF2 seed, and
  the screen says the phrase is not a cryptocurrency wallet. The first four
  letters of each word are enough when typing.
- **Keys:** HKDF-SHA256 derives from the 128 bits one Ed25519 _recovery key_
  and one X25519 _recovery box key_.
- **Servers store a commitment, not a key.** Each server stores
  `SHA-256("partycast-recovery-commitment-v1" ‖ fingerprint ‖ recovery key)`
  for the member, which differs per server and reveals nothing until used.
  Devices keep only the two public keys, so they can commit the phrase on any
  server joined later, and seal the server list to it.
- **The server list travels with the phrase.** Each device keeps, on every
  server, a _recovery snapshot_: the list of servers (origin, fingerprint,
  key, name), padded to 4 KiB steps and sealed with HPKE to the recovery box
  key. Servers never see the box key, so they can neither read nor forge it.
- **Recovering:** on a new device, the person types the phrase and the
  address or an invitation link of any one server they were on. The client
  reveals the recovery key to that server and signs the challenge with it and
  with the new device's key (`POST /auth/recover`). The server finds the
  member by the commitment, enrolls the new key and returns the snapshot. The
  client then recovers on every server in it. "Sign out my other devices" is
  on by default and revokes every other device key on each server.
- **The phrase outranks devices.** Replacing or removing one needs the old
  phrase, or else waits seven days, during which every device of the member
  sees a notice and a recovery with the old phrase cancels it; revoking the
  device that asked cancels it too. Admins may remove a member's phrase at
  once.
- **A first phrase waits too, unless the member has had one device only.**
  A device key may set a phrase where none exists. It takes effect at once
  when that device has been the member's only one for seven days, or since
  the member joined, counting devices revoked in that time. Otherwise it
  waits seven days like a replacement, or takes effect at once when a second
  device approves it; both devices must have been linked for at least seven
  days. A thief with an unlocked device therefore cannot become the highest
  authority by setting the first phrase, by linking a device of their own to
  approve it, or by revoking the owner's other devices first. Each of those
  leaves a week in which one of the owner's devices, a moderator or an admin
  recovery link ([ADR 0034](0034-admin-recovery-links.md)) revokes the
  stolen device, which cancels the change.
- **After a recovery,** the recovery key is known to the servers it was used
  on; colluding servers could now link the person. The client therefore
  offers a new phrase right away, which replaces the old one immediately
  because the person holds it.

### When it is offered

Never before first use. The client suggests it, in a dismissible banner and
in User Settings → Advanced → Identity, after the person joins a second
server, links a device, or is made a moderator or above, and when the
client has run for seven days without one. An owner's client asks once more,
because an owner who loses every device needs the host's command line.

### Checking it later

User Settings → Advanced → Identity → "Check my phrase" opens the secure
window, where the person types the words. The main process derives the
recovery key from them and compares it with the public key the device keeps.
Nothing is sent to a server and nothing changes, so a copying mistake is
found while the person still has a device, not during a recovery. A device
that does not hold the public key yet, because the phrase was made on
another device and the message has not arrived, says so.

### Where it is never kept

The main process creates the 128 bits, shows the words in a dedicated
_secure window_ (its own session partition and origin, so it never shares a
renderer process with server content, and no network access), asks for three
of the words back, derives the public keys and the commitments, and erases
the secret. The phrase is never written to disk, settings, logs or crash
reports, never put on the clipboard (there is no copy button), never sent to
the main window's renderer, and never sent to a server. It cannot be shown
again; the person makes a new one instead.

## Alternatives considered

- **The phrase is the device seed.** Simple and needs no server changes, but
  devices would hold the phrase, and per-device revocation is lost.
- **A recovery key per server, derived like member keys.** Unlinkable even
  after use, but every later join would need the phrase typed again.
- **The phrase alone, no server list.** The person would have to remember
  every server. Recovery still needs one address, because there is no
  directory to find the rest.

## Consequences

- Recovery restores identity and the list of servers from one address and
  twelve words.
- Snapshots cost a write per server whenever the list changes.
- Using the phrase reveals the recovery key to those servers; the immediate
  offer of a new phrase limits the window.
- A person with two devices waits a week for a first phrase to count, or
  confirms it on the second device. A person who has just recovered with an
  admin link waits the week.
- The construction (a hash commitment to a public key, then HPKE) uses
  standard parts; its use here needs the Phase 8 review.
