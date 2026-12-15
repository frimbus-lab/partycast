// English messages: the source of every key (see types.ts). Failures follow roadmap
// principle 5: say what happened, then what to do, including what to ask the host.

import { accessEn } from './access-en';
import { attachmentsEn } from './attachments-en';
import { connectionEn } from './connection-en';
import { devicesEn } from './devices-en';
import { enAdmin } from './en-admin';
import { enSettings } from './en-settings';
import { findEn } from './find-en';
import { phraseEn } from './phrase-en';
import { recoveryEn } from './recovery-en';
import { updatesEn } from './updates-en';
import { voiceEn } from './voice-en';
import { watchLinkEn } from './watch-link-en';

export const en = {
  app: {
    name: 'PartyCast',
    skipToContent: 'Skip to main content',
    close: 'Close',
    starting: 'Starting PartyCast…',
    loadFailed:
      'PartyCast could not read the servers saved on this device. Restart the app; if this keeps happening, report it with the app version.',
  },
  identity: {
    unprotected:
      'No system keyring was found, so your identity is stored unencrypted on this device.',
    failed: 'Your device identity could not be loaded. Restart PartyCast to try again.',
    dismiss: 'Dismiss',
  },
  ...enSettings,
  ...recoveryEn,
  ...accessEn,
  ...phraseEn,
  ...devicesEn,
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
    nicknameDefaultHint:
      'Leave it empty to use your default nickname, {nickname}, which follows your changes. Up to 32 characters.',
    nicknameNeeded: 'Type a nickname. You have no default nickname to use instead.',
    makeDefault: 'Also use it as my default nickname',
    pictureLabel: 'Your picture',
    pictureDefaultHint: 'Leave it to use your default picture, which follows your changes.',
    pictureHint: 'Optional. Without one, the group sees your initials.',
    nicknamePausedHint:
      'Your default nickname is paused until you keep it in My Profile, so type one. Up to 32 characters.',
    picturePausedHint:
      'Your default picture is paused until you keep it in My Profile; this server gets it then. Until then, the group sees your initials.',
    choosePicture: 'Choose a picture…',
    useDefaultPicture: 'Use my default picture',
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
  connection: connectionEn,
  attachments: attachmentsEn,
  voice: voiceEn,
  watchLink: watchLinkEn,
  updates: updatesEn,
  shell: {
    servers: 'Servers',
    addServer: 'Add a server',
    channels: 'Text channels',
    noChannels: 'This server has no channels yet.',
    unread: '{name}, unread',
    mentions: { one: '{count} mention', other: '{count} mentions' },
    noChannelPlaceholder: 'Pick a channel to start talking.',
    members: 'Members',
    membersHeading: 'Members — {count}',
    groups: {
      owner: 'Owner — {count}',
      admin: 'Admins — {count}',
      moderator: 'Moderators — {count}',
      member: 'Members — {count}',
      newMember: 'New members — {count}',
    },
    offline: 'Offline — {count}',
    you: '{name} (you)',
    memberSince: 'Member since {date}',
    showMembers: 'Show the member list',
    hideMembers: 'Hide the member list',
    memberOptions: 'Options for {name}',
    leave: 'Leave server',
    leaveFailed: 'You did not leave the server. {reason}',
    forget: 'Forget this server',
    forgetFailed: 'The server was not forgotten. {reason}',
    newMember:
      'You joined as a new member: you see only this channel until a moderator approves you.',
    newMemberWaiting: 'You joined as a new member. A moderator will approve you soon.',
    waitingTitle: 'Waiting for approval',
    waitingForApproval:
      'Welcome! A moderator will approve you soon, and then you will see every channel.',
    waiting: {
      one: '{count} new member is waiting for approval.',
      other: '{count} new members are waiting for approval.',
    },
    review: 'Review',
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
    deleted: 'Message deleted',
    edited: '(edited)',
    editedAt: 'Edited {date}',
    silent: 'Sent without notifications',
    replyDeleted: 'Original message deleted',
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
    arrivalsRegion: 'New messages',
    typingRegion: 'Who is typing',
    announceMessage: '{name}: {text}',
    announceMention: '{name} mentioned you: {text}',
    announceMany: {
      one: '{count} new message from {names}',
      other: '{count} new messages from {names}',
    },
    announceManyPeople: { one: '{count} new message', other: '{count} new messages' },
    announceMentioned: { one: '{names} mentioned you.', other: '{names} mentioned you.' },
    announceSpoiler: 'spoiler',
    mentionsYou: 'Mentions you.',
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
    actions: 'Message actions',
    menu: 'Message options',
    more: 'More actions',
    reply: 'Reply',
    edit: 'Edit',
    delete: 'Delete',
    cancel: 'Cancel',
    save: 'Save',
    dismiss: 'Dismiss',
    editLabel: 'Edit message',
    editHint: 'Enter to save, Escape to cancel.',
    editFailed: 'Your edit was not saved. {reason}',
    deleteTitle: 'Delete this message?',
    deleteOthersTitle: 'Delete {name}’s message?',
    deleteBody: 'This cannot be undone.',
    deleteOthersBody: 'This cannot be undone. The server’s audit log records that you deleted it.',
    deleteTip: 'Tip: hold Shift when you choose Delete to skip this question.',
    deleteFailed: 'The message was not deleted. {reason}',
    replyingTo: 'Replying to',
    ping: 'Mention',
    pingHint: 'Mention {name} with this reply',
    cancelReply: 'Cancel reply',
    replyTargetDeleted:
      'The message you were replying to was deleted. Yours will be sent without it.',
    react: 'Add reaction',
    quickReact: 'React with {emoji}',
    quickUnreact: 'Remove your {emoji} reaction',
    reactFailed: 'The reaction was not changed. {reason}',
    pickerTitle: 'Add a reaction',
    pickerEmoji: 'Emoji',
    pickerOther: 'Or type any emoji',
    pickerAdd: 'Add',
    pickerInvalid: 'Type or paste a single emoji.',
    pickerFull: 'This message already has 20 different reactions; react with one of them.',
    suggestionsLabel: 'Members to mention',
    suggestions: {
      one: '{count} member matches. Up and Down to choose, Enter to mention.',
      other: '{count} members match. Up and Down to choose, Enter to mention.',
    },
  },
  notifications: {
    title: 'Notifications',
    level: { all: 'All messages', mentions: 'Only @mentions', nothing: 'Nothing' },
    inherit: 'Server default ({level})',
    mute: 'Mute',
    muteFor: {
      quarter: 'For 15 minutes',
      hour: 'For 1 hour',
      evening: 'For 8 hours',
      day: 'For 24 hours',
    },
    muteForever: 'Until I turn it back on',
    mutedUntil: 'Muted until {time}',
    mutedForever: 'Muted until you turn it back on',
    unmute: 'Unmute',
    channelMenu: '#{name} options',
    serverMenu: 'Server options',
    markRead: 'Mark as read',
    muted: 'muted',
  },
  ...findEn,
  shortcuts: {
    title: 'Keyboard shortcuts',
    close: 'Done',
    everywhere: 'Anywhere',
    inChannel: 'In a channel',
    onMessage: 'On a focused message',
    switcher: 'Switch to a channel or server',
    nextUnread: 'Next unread channel',
    previousUnread: 'Previous unread channel',
    settings: 'Open the User Settings',
    sheet: 'Show these shortcuts',
    members: 'Show or hide the member list',
    markRead: 'Mark the channel read and jump to the present',
    editLast: 'Edit your last message, from an empty composer',
    mention: 'Mention someone',
    newLine: 'New line',
    move: 'Move between messages',
    edit: 'Edit your message',
    reply: 'Reply',
    react: 'Add a reaction',
    delete: 'Delete (with Shift, without asking)',
    menu: 'Open the message’s menu',
  },
  presence: {
    idle: 'Idle',
  },
  roles: {
    owner: 'Owner',
    admin: 'Admin',
    moderator: 'Moderator',
    member: 'Member',
    newMember: 'New member',
  },
  admin: enAdmin,
  failure: {
    unreachable:
      'Could not reach the server. Check your internet connection; if it works, the server may be offline, so ask the host.',
    server_down:
      'The server is down for the moment; its host’s proxy answered in its place. Try again later, or ask the host.',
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
    invalid_address:
      'That is not a server address. Type it as the admin wrote it, such as amigos.example.com, without a path.',
    invalid_fingerprint:
      'That is not a fingerprint. Fingerprints start with pc1-; copy it again from the admin, or leave it empty.',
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
    password_incorrect: 'That password is not right.',
    invalid_nickname: 'The server did not accept that nickname. Pick another one.',
    kicked: 'A moderator removed you from this server. To come back, you need a new invitation.',
    left: 'You left this server.',
    nickname_taken: 'Someone on this server already uses that nickname. Pick another one.',
    banned: 'You are banned from this server.',
    last_owner:
      'You are the last owner, so you cannot leave. The host can make another member an owner from the command line first.',
    device_revoked: 'This device was signed out of this server. Link it again to use it here.',
    last_device:
      'This is your only device on this server, so it cannot be signed out. Leave the server instead.',
    key_in_use:
      'This computer already joined this server separately. Leave that membership to link it, or keep both.',
    inbox_full:
      'Your other device has too many updates waiting on this server. Open PartyCast on it, then try again.',
    approval_not_allowed:
      'This device cannot approve that phrase. Only a first phrase can be approved, from another device, and both devices need to have been linked for at least seven days.',
    forbidden: 'Your role on this server does not allow that.',
    feature_disabled: 'This server does not offer that. Ask its host to turn it on.',
    invalid_channel_name: 'Channel names need 1 to 32 visible characters.',
    invalid_message: 'Messages need 1 to 4000 characters and cannot be blank.',
    reaction_limit: 'This message already has as many different reactions as it can hold.',
    invalid_image:
      'The server could not use that picture. Use a PNG, JPEG or WebP image of at most 5 MB and 2048 × 2048 pixels.',
    too_many_uploads:
      'You have uploaded several pictures you do not show. Show one of them, or wait, before uploading another.',
    rate_limited: 'Too many attempts in a short time. Wait a minute, then try again.',
    busy: 'The server is busy. Try again in a moment.',
    file_too_large: 'That file is larger than this server accepts.',
    storage_full: 'This server has no room left for files. Ask its host to make room.',
    invalid_attachment:
      'A file in this message could not be sent with it. Remove it and attach it again.',
    watch_full: 'As many guests as this server allows are already watching.',
    not_sharing: 'Share your screen in a voice channel first.',
    not_found: 'The server could not find that. It may have been deleted.',
    internal:
      'The server hit an unexpected error. Try again later; if it continues, ask the host to check the server log.',
    too_many_connections:
      'This account already has 8 connections to the server. Close PartyCast on another device or window, then reconnect.',
    protocol:
      'PartyCast and the server disagreed about the protocol. Update the app; if that does not help, ask the host to update the server.',
  },
} as const;
