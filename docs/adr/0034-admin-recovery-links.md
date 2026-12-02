# 34. Admin recovery links

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Some people will lose every device and have no recovery phrase
([ADR 0033](0033-the-recovery-phrase.md)). The community knows them; the
host can vouch for them. Joining again with an ordinary invitation makes a
new member, losing their role, nickname history and the mentions of them.
But a persuasive stranger can also claim to be someone who lost their
laptop.

## Decision

- **A recovery link is a member-bound invitation.** An admin opens the
  member's profile in Server settings → Members and chooses "Create a
  recovery link". The server creates a code like a device invitation
  ([ADR 0029](0029-linked-devices-are-separate-keys-on-each-server.md)),
  bound to that member, usable once, valid for 24 hours by default and 7 days
  at most, stored as a hash. The link is
  `https://amigos.example.com/r/<code>#<fingerprint>`, with a `partycast://`
  app form and a landing page that, like the invitation page, reveals nothing
  about the code.
- **It restores the same member:** id, nickname, role, messages, read state.
  The person opens the link on any device, sees "Recover your membership of
  Os Amigos as Ana", and signs in with that device's key, which joins the
  member.
- **Other devices are signed out by default.** The admin may untick it. The
  premise is that the person lost them, and a device that is still in a
  stranger's hands should not stay.
- **Who may create one:** admins, for members ranked below them; owners, for
  anyone including other owners. A lone owner who lost everything asks the
  host, who runs `partycast-server recovery-link create --member <id>`.
- **Limiting impersonation:**
  - The dialog shows when the member's devices were last active and warns
    when one was active in the last 14 days: "Someone who lost every device
    would not have been online two hours ago."
  - It asks the admin to confirm the person's identity outside PartyCast,
    in words that name what is at stake: the stranger would read and write
    as Ana.
  - The member's other devices, if not signed out, are told at once, and
    every device the member still has sees the new device in their list.
  - Every step is in the audit log: `recoveryLinkCreated` and
    `recoveryLinkRevoked` with the admin as actor and the member as target,
    then `memberRecovered` with `link` as detail and `deviceRevoked` for each
    device signed out.
  - Admins may list and revoke unused links (`GET /recovery-links`).
  - A member has at most one usable link: creating one revokes the member's
    earlier unused links, so a link sent to the wrong person stops working
    when the right one is made.
- **No waiting period.** A delay that the member's old devices could cancel
  helps only when the old devices still work, which is exactly when a
  recovery link is not needed.

## Consequences

- Recovery without a phrase depends on the admins' judgement, as it does in
  every community. The software makes the risk explicit and visible
  afterwards; it cannot remove it.
- A successful impersonation gives the stranger the member's access until a
  moderator revokes the device or an admin issues a link to the real person.
- Links and device invitations share one table, `device_invitations`, and
  one redemption path.
