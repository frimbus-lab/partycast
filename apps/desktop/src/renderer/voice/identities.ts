// Participants are named by identity, the member id in decimal (voice.md §2).

/** Participant identities as member ids; anything else is not a member. */
export function memberIds(identities: readonly string[]): Set<number> {
  const ids = identities.filter((identity) => /^[1-9][0-9]{0,15}$/.test(identity)).map(Number);
  return new Set(ids.filter(Number.isSafeInteger));
}
