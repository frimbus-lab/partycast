// English messages for recovery links (ADR 0034): the screen of the person who lost their
// devices, and the admin's dialog and list in Server settings → Members.

export const recoveryEn = {
  recover: {
    checking: 'Checking the recovery link…',
    eyebrow: 'Recover your membership of',
    what: 'This device becomes one of your devices in this community, with your nickname, role and history.',
    signOut:
      'The admin who made this link chose whether your other devices are signed out. If they chose it, those devices are signed out as soon as you recover.',
    trust:
      'Continue only if an admin of {community} sent you this link because you lost your devices.',
    labelLabel: 'Name this device',
    labelHint: 'Optional. It names this device in your list of devices, e.g. “Laptop”.',
    submit: 'Recover membership',
    recovering: 'Recovering…',
    cancelled: 'You did not recover. Nothing was sent.',
    doneTitle: 'Welcome back, {nickname}',
    doneBody:
      'This device is now one of {nickname}’s devices in {community}, with your role and history.',
    alreadyTitle: 'This device is already yours',
    alreadyBody:
      'This device was already one of {nickname}’s devices in {community}, so it just signed in. The recovery link was not used.',
    open: 'Open {community}',
    failedTitle: 'This recovery link didn’t work',
    invalidLink:
      'This recovery link is incomplete, or PartyCast no longer has it. Open or paste the whole link again.',
    unusable:
      'This recovery link no longer works. It was used, it expired or was revoked, or whoever made it can no longer make one. Ask an admin of {community} for a new link.',
    banned: 'This device is banned from {community}, so it cannot recover a membership there.',
    keyInUse:
      'This device already has another membership in {community}, so it cannot also become this member’s device.',
    keyInUseLeave:
      'Leave that other membership first, then open the recovery link again. Leaving removes that membership from the server.',
    keyInUseOther: 'Recover on another device instead.',
    leave: 'Leave {community}…',
    unsupported:
      '{community} runs a server version that cannot take recovery links. Ask the host to update it.',
    mismatch:
      'The server at this link’s address does not match its fingerprint, so PartyCast did not contact it further. The link may have been altered, or someone else may control the address. Ask the admin to send the link again another way.',
    pinConflict:
      'This device knows {origin} with a different fingerprint. If the host reinstalled the server, forget it in the server menu first; otherwise someone else may control the address.',
    labelInvalid: 'The server did not accept that device name. Pick another one.',
  },
  recoveryLinks: {
    menuLabel: 'Create a recovery link for {name}',
    title: 'Recovery link for {name}',
    lede: 'A recovery link gives {name}’s membership back on a new device, with their nickname, role and history. Make one only for someone who lost every device.',
    devices: 'When {name}’s devices were last active',
    devicesLoading: 'Loading {name}’s devices…',
    devicesFailed: 'Could not load {name}’s devices. {reason}',
    noDevices: '{name} has no devices on this server.',
    unnamed: 'Unnamed device',
    today: 'today',
    yesterday: 'yesterday',
    daysAgo: { one: '{count} day ago', other: '{count} days ago' },
    activeWhen: 'Active {when}',
    activeOn: 'Last active on {date}',
    neverSeen: 'Not seen since the server began recording',
    recent:
      'One of {name}’s devices was active {when}. Someone who lost every device would not have been online {when}. Talk to {name} before you go on.',
    confirm:
      'I confirmed outside PartyCast, in person or by a call, that I am talking to {name}. Whoever opens this link will read and write as {name} in {community}.',
    confirmNeeded: 'Confirm first that you are talking to {name}.',
    signOut: 'Sign out {name}’s other devices',
    signOutHint:
      'Recommended: a lost device may be in someone else’s hands. Untick it only if {name} still has a device they trust.',
    lifetime: 'The link works for',
    hour: '1 hour',
    day: '24 hours',
    threeDays: '3 days',
    week: '7 days',
    replaces: 'Creating it revokes any earlier recovery link for {name}.',
    create: 'Create recovery link',
    creating: 'Creating…',
    failed: 'The recovery link was not created. {reason}',
    link: 'Recovery link',
    shownOnce:
      'It is shown only now. Copy it before you close this dialog, and send it to {name} privately.',
    worksUntil: 'It works once, until {date}.',
    willSignOut: 'Opening it signs out {name}’s other devices.',
    keepsDevices: 'Opening it keeps {name}’s other devices signed in.',
    copyCleared: 'Copied. PartyCast clears it from the clipboard in 10 minutes.',
    unverified:
      'The server made the link, but its answer did not name this server, so PartyCast does not show it. Revoke it below and make another.',
    done: 'Done',
    heading: 'Recovery links',
    note: 'Links that can still be used. Creating a new link for a member revokes their earlier one.',
    none: 'No recovery link can be used now.',
    formerMember: 'A former member',
    madeBy: 'Made by {name}',
    madeByHost: 'Made by the host',
    expires: 'Expires {date}',
    signsOut: 'Signs out other devices',
    keeps: 'Keeps other devices',
    revoke: 'Revoke',
    revokeLabel: 'Revoke the recovery link for {name}',
    revokeTitle: 'Revoke the recovery link for {name}?',
    revokeBody: 'The link stops working at once. You can make a new one later.',
    revoking: 'Revoking…',
    revokeFailed: 'The recovery link was not revoked. {reason}',
  },
} as const;
