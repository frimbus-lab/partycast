// Participants are named by identity, the member id in decimal (voice.md §2).

/**
 * `emit`, called only when the identities differ from the last ones, in any order: LiveKit
 * reports its active speakers often, and each report would otherwise redraw every view.
 */
export function onlyChanges(emit: (identities: readonly string[]) => void) {
  let last = '';
  return (identities: readonly string[]) => {
    const key = [...identities].sort().join(',');
    if (key !== last) {
      last = key;
      emit(identities);
    }
  };
}

/** Participant identities as member ids; anything else is not a member. */
export function memberIds(identities: readonly string[]): Set<number> {
  const ids = identities.filter((identity) => /^[1-9][0-9]{0,15}$/.test(identity)).map(Number);
  return new Set(ids.filter(Number.isSafeInteger));
}
