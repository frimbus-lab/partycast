// English messages for watch links (voice.md §8): inviting browser guests to watch a
// screen share, the link while it lives, how it ended, and the mark others in the voice
// channel see. en.ts mounts it as `watchLink`.

export const watchLinkEn = {
  invite: 'Invite to watch in a browser',
  live: 'Watching in a browser: {count} of {max}',
  title: 'Watch in a browser',
  intro:
    'Anyone with the link can watch your screen share in a web browser, without PartyCast or an account, until you stop web watching or stop sharing.',
  receive: 'Guests will receive',
  picture: {
    modest: 'Your shared screen, at 720p and 30 frames a second.',
    full: 'Your shared screen, at the quality you share it.',
  },
  fullQuality: 'Send guests the full quality',
  fullQualityHint:
    'Your computer encodes and uploads the share a second time for guests. The full quality uses more of both.',
  sound: {
    none: 'No sound from your share: it carries none.',
    app: 'Guests hear {app}',
    appHint: 'Only that application’s sound, nothing else your computer plays.',
    computer: 'Guests hear your computer’s sound',
    computerHint:
      'That is everything your computer plays, the voice call included: guests would hear the other members of this voice channel, and any notification or other sound.',
  },
  microphone: 'Guests hear my microphone',
  microphoneHint:
    'Only while it is on in voice: muted, deafened or without your key held, guests hear nothing from it.',
  listenOnly: 'You can only listen in voice, so guests won’t hear your microphone.',
  never:
    'Guests never see the voice channel, its other members, their cameras or the chat, and never hear the other members’ microphones.',
  neverSeen: 'Guests never see the voice channel, its other members, their cameras or the chat.',
  create: 'Create link',
  creating: 'Creating the link…',
  link: 'Link for guests',
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy the link. Select it and copy it yourself.',
  linkHint: 'Anyone with this link can watch. Share it only with people you want watching.',
  watching: '{count} of {max} guests watching',
  nobody: 'Nobody is watching yet.',
  guests: 'Guests watching',
  guest: 'guest',
  reconnecting: 'Reconnecting web watching… Guests may see the picture freeze.',
  stop: 'Stop web watching',
  done: 'Done',
  cancel: 'Cancel',
  ended: {
    stopped: 'Web watching has ended.',
    ended: 'The server ended web watching.',
    lost: 'Web watching stopped: its connection was lost and couldn’t be restored.',
  },
  newAddress: 'A new link has a new address; the old one no longer works.',
  failed: {
    unreachable: 'Couldn’t start web watching: the stream couldn’t be reached.',
    feature_disabled: 'This server doesn’t offer web watching.',
    forbidden: 'Your role can’t invite people to watch.',
    not_sharing: 'The server doesn’t see your share yet. Try again in a moment.',
    refused: 'Couldn’t create the link: {reason}',
  },
  health: {
    full: 'Browser guests add to it: sending them 720p, or stopping web watching, lightens the load.',
    modest: 'Browser guests add to it: stopping web watching lightens the load.',
  },
  mark: {
    text: 'On the web · {count}',
    label: 'Also open to browser guests: {count} watching',
  },
} as const;
