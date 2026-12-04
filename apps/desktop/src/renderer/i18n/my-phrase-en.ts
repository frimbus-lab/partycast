// English messages of the recovery phrase as the main window shows it (ADR 0033): User
// Settings → Advanced → Identity → Recovery phrase, the suggestion banner, and recovering
// with the phrase at first run. The secure window's own messages are in phrase-en.ts.

export const myPhraseEn = {
  myPhrase: {
    heading: 'Recovery phrase',
    what: 'Twelve words on paper bring you back on every server if you lose all your devices.',
    none: 'You have no recovery phrase yet.',
    kept: 'You have a recovery phrase, and this device can check it.',
    notKept:
      'You have a recovery phrase. This device cannot check it yet: it was made on another device whose message has not arrived.',
    needServer: 'Join a server first: your servers keep the phrase for you.',
    serversLabel: 'The phrase on your servers',
    state: {
      none: 'No phrase',
      inEffect: 'In effect',
      queued: 'Waiting to reach the server',
      unsupported: 'Needs a server update',
      unknown: 'Could not be reached',
    },
    waiting: {
      set: 'The new phrase takes effect on {date}',
      replace: 'The replacement takes effect on {date}',
      remove: 'The removal takes effect on {date}',
      unknown: 'A change takes effect on {date}',
    },
    fromThisDevice: 'asked from this device',
    approvable: 'you can approve it from this device',
    pendingReplaced: '{device} replaced your recovery phrase on {date}.',
    pendingRemoved: '{device} removed your recovery phrase on {date}.',
    pendingTrust:
      'This device accepts the change on {date}, unless you decline it here or sign that device out.',
    anotherDevice: 'Another of your devices',
    confirmChange: 'Confirm',
    declineChange: 'Decline',
    create: 'Create a recovery phrase',
    replace: 'Replace',
    check: 'Check my phrase',
    recover: 'Recover with my phrase',
    remove: 'Remove',
    approve: 'Approve from this device',
    cancelPending: 'Cancel the pending change',
    done: {
      create: 'Your recovery phrase is made. Each server’s state is below.',
      replace: 'Your new recovery phrase is made. Each server’s state is below.',
      recover: 'Your memberships are recovered on this device.',
      check: 'The check is finished.',
      remove: 'Removal asked. Each server removes the phrase after seven days.',
      confirmChange: 'The change is confirmed on this device.',
      declineChange: 'The change is declined. This device keeps the phrase it trusted.',
      approve: 'The new phrase is approved.',
      cancelPending: 'The pending change is cancelled.',
    },
    cancelled: 'Nothing was changed.',
    busy: 'The recovery phrase window is already open.',
    nothing: 'There was nothing to do.',
    failed: 'That did not work. Try again.',
    open: 'The recovery phrase window is open.',
    committed: 'Saved on your servers:',
    recovered: 'Recovered on your servers:',
    commit: {
      set: 'in effect',
      waits: 'waits seven days, or a second device’s approval',
      queued: 'tried again later',
      unsupported: 'needs a server update',
      failed: 'failed',
    },
    recoverOutcome: {
      recovered: 'recovered',
      notMember: 'no member there has this phrase',
      keyInUse: 'this device already has another membership there',
      banned: 'banned',
      unreachable: 'could not be reached',
      tooOld: 'needs a server update',
      pinConflict: 'this device knows it with a different fingerprint',
      failed: 'failed',
    },
    nudge: {
      secondServer:
        'You are on more than one server now. A recovery phrase brings you back on all of them if you lose your devices.',
      linkedDevice:
        'You linked a device. A recovery phrase brings you back if you lose all your devices.',
      moderator:
        'You help run a server now. A recovery phrase brings you back if you lose all your devices.',
      week: 'A recovery phrase brings you back on every server if you lose all your devices.',
      owner:
        'You own a server. Without a recovery phrase, losing every device means its host has to restore you from the command line.',
    },
    notNow: 'Not now',
  },
} as const;
