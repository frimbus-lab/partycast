// English messages: the source of every key (see types.ts). Failures follow roadmap
// principle 5: say what happened, then what to do, including what to ask the host.

export const en = {
  app: {
    name: 'PartyCast',
    skipToContent: 'Skip to main content',
    starting: 'Starting PartyCast…',
    loadFailed:
      'PartyCast could not read the servers saved on this device. Restart the app; if this keeps happening, report it with the app version.',
  },
  identity: {
    unprotected:
      'No system keyring was found, so your identity is stored unencrypted on this device.',
    failed: 'Your device identity could not be loaded. Restart PartyCast to try again.',
  },
  preferences: {
    open: 'Preferences',
    title: 'Preferences',
    language: 'Language',
    languageSystem: 'Same as system ({language})',
    theme: 'Theme',
    themeDark: 'Dark',
    themeLight: 'Light',
    close: 'Done',
  },
  languages: {
    en: 'English',
    'pt-BR': 'Português (Brasil)',
  },
  add: {
    firstRunEyebrow: 'Welcome to PartyCast',
    firstRunTitle: 'Got an invitation?',
    firstRunLede:
      'Every PartyCast server belongs to the friend who hosts it. Paste the invitation link they sent you, and you are one nickname away from the group.',
    title: 'Add a server',
    lede: 'Paste an invitation link from the server’s host.',
    linkLabel: 'Invitation link',
    linkHint: 'It looks like https://server.example/i/code#pc1-…',
    submit: 'Continue',
    back: 'Back',
    empty: 'Paste an invitation link first.',
  },
  join: {
    checking: 'Checking the invitation…',
    failedTitle: 'This invitation didn’t work',
    eyebrow: 'You’re invited to',
    server: 'Server',
    fingerprint: 'Fingerprint',
    nicknameLabel: 'Your nickname',
    nicknameHint: 'How the group sees you. Up to 32 characters.',
    submit: 'Join server',
    joining: 'Joining…',
    noAccount: 'No account or password. PartyCast keeps a key for this server on this device.',
    notNow: 'Not now',
    tryAnother: 'Use another link',
    retry: 'Try again',
    cancelled: 'Joining cancelled. Join whenever you’re ready.',
    opening: 'Opening {community}…',
  },
  nickname: {
    empty: 'Type a nickname.',
    tooLong: 'Use at most 32 characters; this nickname has {length}.',
    invisible: 'Remove invisible or control characters from the nickname.',
    blank: 'Use at least one visible character.',
  },
  conflict: {
    eyebrow: 'Identity changed',
    keep: 'Keep using {name}',
    presentedName: 'Name it gives now (not verified)',
    title: 'This server’s identity has changed',
    body: 'This address now presents a different fingerprint from the one this device joined. That happens when the host reinstalls the server, but it can also mean someone else controls the address.',
    advice:
      'Ask the host whether they reinstalled the server. If they did, forget it here, then join again with this invitation.',
    pinned: 'Joined with',
    presented: 'Now presents',
    forget: 'Forget server',
    forgetCancelled: 'The server was not forgotten.',
  },
  status: {
    connecting: 'Connecting…',
    connected: 'Connected',
    reconnecting: 'Connection lost. Reconnecting…',
    failed: 'Disconnected',
    retry: 'Reconnect',
  },
  shell: {
    servers: 'Servers',
    addServer: 'Add a server',
    channels: 'Text channels',
    noChannels: 'This server has no channels yet.',
    unread: '{name}, unread',
    mentions: { one: '{count} mention', other: '{count} mentions' },
    noChannelPlaceholder: 'Pick a channel to start talking.',
    members: 'Members',
    memberCount: { one: '{count} member', other: '{count} members' },
    online: 'Online — {count}',
    offline: 'Offline — {count}',
    you: '{name} (you)',
    memberSince: 'Member since {date}',
  },
  chat: {
    messages: 'Messages in #{name}',
    loading: 'Loading messages…',
    loadingOlder: 'Loading older messages…',
    loadFailed: 'Messages could not be loaded. {reason}',
    retry: 'Try again',
    crashed: '#{name} could not be shown: something the server sent is not valid.',
    beginning: 'This is the start of #{name}.',
    emptyTitle: 'Welcome to #{name}',
    emptyBody: 'No messages yet. Say hi to get things started.',
    unknownMember: 'former member',
    edited: '(edited)',
    editedAt: 'Edited {date}',
    silent: 'Sent without notifications',
    replyTo: 'Reply to {name}',
    replyDeleted: 'Original message was deleted',
    replyLoading: 'Loading the original message…',
    replyUnavailable: 'The original message could not be loaded',
    jumpToReply: 'Jump to the replied-to message from {name}',
    reaction: { one: '{emoji}: {count} reaction', other: '{emoji}: {count} reactions' },
    reactionMine: {
      one: '{emoji}: you reacted',
      other: '{emoji}: {count} reactions, including yours',
    },
    spoiler: 'Spoiler, hidden. Activate to reveal it.',
    newDivider: 'New',
    newMessages: {
      one: '{count} new message since {time}',
      other: '{count} new messages since {time}',
    },
    manyNewMessages: 'More than {count} new messages since {time}',
    jumpToUnread: 'Jump to them',
    jumpToPresent: 'Jump to present',
    newBelow: { one: '{count} new message', other: '{count} new messages' },
    typing: { one: '{names} is typing…', other: '{names} are typing…' },
    typingSeveral: 'Several people are typing…',
    composer: 'Message #{name}',
    send: 'Send',
    charactersLeft: { one: '{count} character left', other: '{count} characters left' },
    charactersOver: {
      one: '{count} character over the limit',
      other: '{count} characters over the limit',
    },
    blank: 'Type a message first.',
    controlCharacters: 'Remove the invisible control characters before sending.',
    sending: 'Sending…',
    notSent: 'Not sent. {reason}',
    retrySend: 'Retry',
    discard: 'Discard',
  },
  presence: {
    online: 'Online',
    idle: 'Idle',
    offline: 'Offline',
  },
  roles: {
    owner: 'Owner',
    admin: 'Admin',
    moderator: 'Moderator',
    member: 'Member',
  },
  failure: {
    unreachable:
      'Could not reach the server. Check your internet connection; if it works, the server may be offline, so ask the host.',
    not_partycast:
      'That address answered, but not as a PartyCast server. Check the link with the host.',
    fingerprint_mismatch:
      'The server’s identity does not match the invitation, so PartyCast did not sign in. Ask the host for a new link before trying again.',
    proof_invalid:
      'The server could not prove its identity, so PartyCast stopped before signing in. Ask the host to check the server.',
    unexpected:
      'The server answered in a way PartyCast does not understand. Try again; if it keeps happening, ask the host to update the server.',
    invalid_link:
      'That is not a PartyCast invitation link. Links look like https://server.example/i/code#pc1-…; ask the host for a new one.',
    not_joined: 'This device has not joined that server. Join it with an invitation link.',
    invalid_request: 'PartyCast refused an invalid request. Restart the app and try again.',
    pin_conflict:
      'This device knows a different identity for this server. Forget the server, then join again.',
    cancelled: 'Cancelled. Nothing was changed.',
    incompatibleApp:
      'This server needs a newer version of PartyCast. Update the app, then try again.',
    incompatibleServer:
      'This server runs a PartyCast version too old for this app. Ask the host to update the server.',
    bad_request:
      'The server rejected the request as malformed. Update PartyCast; if that does not help, ask the host.',
    authentication_failed:
      'The server did not accept this device’s sign-in. Try again; if it keeps failing, ask the host to check the server.',
    unauthorized: 'Your session on this server ended. Reconnect to sign in again.',
    not_a_member: 'This device is not a member of this server. Ask the host for a new invitation.',
    invitation_invalid:
      'This invitation has expired, been revoked or been used up. Ask the host for a new one.',
    invalid_nickname: 'The server did not accept that nickname. Pick another one.',
    forbidden: 'Your role on this server does not allow that.',
    invalid_channel_name: 'Channel names need 1 to 32 visible characters.',
    invalid_message: 'Messages need 1 to 4000 characters and cannot be blank.',
    reaction_limit: 'This message already has as many different reactions as it can hold.',
    rate_limited: 'Too many attempts in a short time. Wait a minute, then try again.',
    busy: 'The server is busy with other sign-ins. Try again in a moment.',
    not_found: 'The server could not find that. It may have been deleted.',
    internal:
      'The server hit an unexpected error. Try again later; if it continues, ask the host to check the server log.',
    too_many_connections:
      'This account already has 8 connections to the server. Close PartyCast on another device or window, then reconnect.',
    protocol:
      'PartyCast and the server disagreed about the protocol. Update the app; if that does not help, ask the host to update the server.',
  },
} as const;
