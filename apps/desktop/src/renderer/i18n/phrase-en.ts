// English messages of the recovery phrase's secure window (ADR 0033): making, writing down,
// checking and recovering with the twelve words.

export const phraseEn = {
  phrase: {
    title: 'Recovery phrase',
    cancel: 'Cancel',
    close: 'Close',
    back: 'Back',
    intro: {
      heading: 'Your recovery phrase',
      what: 'Twelve words, written on paper, bring you back on every server you belong to if you ever lose all your devices.',
      paper:
        'Write them on paper and keep it somewhere safe. Do not photograph them, save them in a file or send them to anyone: whoever has these words can become you.',
      once: 'PartyCast shows the words once and never keeps them. If you lose the paper, make a new phrase.',
      wallet:
        'This is not a cryptocurrency wallet. Never type these words into a wallet or a website.',
      replacing:
        'You already have a phrase. A new one replaces it: at once if you type your current phrase, otherwise after seven days on each server.',
      show: 'Show my words',
      current: 'I have my current phrase',
    },
    words: {
      heading: 'Write these words down, in order',
      hint: 'They will not be shown again. Nothing is copied: write each word by hand.',
      word: 'Word {number}',
      written: 'I wrote them down',
    },
    confirm: {
      heading: 'Check what you wrote',
      hint: 'Type these words from your paper. The first four letters are enough.',
      wrong: 'One of these words is not what you were shown. Check your paper and try again.',
      submit: 'Check',
      again: 'Show the words again',
    },
    enter: {
      recoverHeading: 'Recover with your phrase',
      recoverHint:
        'Type your twelve words, in order. The first four letters of each word are enough.',
      checkHeading: 'Check your phrase',
      checkHint:
        'Type the words from your paper. Nothing is sent anywhere and nothing changes; you only learn whether you copied them right.',
      currentHeading: 'Type your current phrase',
      currentHint: 'With your current phrase, the new one replaces it at once on every server.',
      address: 'Address or invitation link of one of your servers',
      addressHint: 'For example amigos.example.com. PartyCast finds your other servers from there.',
      signOut: 'Sign out my other devices',
      signOutHint:
        'Recommended if you lost them or someone else may have them. They stop working on every server.',
      recover: 'Recover',
      check: 'Check',
      continue: 'Continue',
      unknownWord: 'Word {number} is not one of the phrase words.',
      badChecksum: 'One of the words is wrong. Check each word against your paper.',
      notCurrent: 'These words are not your current phrase. Check your paper.',
      badAddress:
        'That address cannot be reached this way. Type an address such as amigos.example.com, or paste an invitation link.',
      declined: 'You did not connect to that server. Nothing was sent.',
      unreachable:
        'That server does not answer. Check the address, or try another of your servers.',
      pinConflict: 'This device knows another server at that address. Try another of your servers.',
    },
    working: 'Working…',
    recovered: {
      heading: 'Your servers',
      recovered: 'Recovered',
      notMember: 'This phrase does not belong to a member here.',
      keyInUse: 'This computer already joined separately.',
      banned: 'You are banned from this server.',
      unreachable: 'Does not answer right now.',
      tooOld: 'Runs an older PartyCast. Ask its host to update it.',
      pinConflict: 'This device knows another server at this address.',
      failed: 'Could not recover here.',
      retry: 'Try again',
      continue: 'Continue',
    },
    offer: {
      heading: 'Make a new phrase now',
      why: 'To recover, you revealed your phrase’s key to these servers. Servers that compared notes could now tell it was you on each of them.',
      fix: 'A new phrase fixes that: it replaces the old one at once on each server, because you have the old one. Then you can throw the old paper away.',
      make: 'Make a new phrase',
      later: 'Not now',
    },
    checked: {
      matches: 'These words match your recovery phrase.',
      doesNotMatch: 'These words are not your recovery phrase. Nothing was changed.',
      noRecoveryKey:
        'This device does not know your phrase yet. It was made on another device, and this one has not heard of it. Try again later, or check on the device where you made it.',
    },
    done: {
      heading: 'Your phrase is ready',
      replaced: 'Your old phrase stopped working where it was replaced.',
      set: 'In effect',
      waits: 'Starts in seven days, or sooner if another of your devices approves it.',
      queued: 'Does not answer now; PartyCast will try again.',
      unsupported: 'Runs an older PartyCast, which cannot keep a phrase.',
      failed: 'Could not register it here.',
      none: 'You have not joined a server yet. The phrase is registered on each server you join.',
      finish: 'Done',
    },
    abandoned:
      'Nothing was registered. The words you wrote down are not your phrase: you can throw that paper away.',
  },
} as const;
