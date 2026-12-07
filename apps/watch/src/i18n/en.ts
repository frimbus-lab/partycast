import type { Strings } from './strings';

export const en: Strings = {
  loading: 'Opening the stream…',
  invalid: {
    title: 'This link is incomplete',
    body: 'The watch link is missing its code, or part of it was cut off. Ask the person sharing for the whole link and open it again.',
  },
  name: {
    title: 'Watch a stream',
    body: 'You can watch without an account or an app. Nothing is saved on this device.',
    label: 'Your name',
    hint: 'The person sharing sees it while you watch.',
    submit: 'Watch',
    empty: 'Type a name to watch.',
    long: 'Use 32 characters at most.',
    hidden:
      'Some of these characters don’t show or turn text around. Use letters, numbers, spaces, punctuation and emoji.',
    blank: 'Type a name people can see.',
    refused: 'The server did not accept this name. Try another one.',
  },
  connecting: { title: 'Connecting…', body: 'Getting the stream ready.' },
  unknown: {
    title: 'This link doesn’t work',
    body: 'The stream may have ended, or the link was copied incompletely. Ask the person sharing for a new link.',
  },
  full: {
    title: 'The stream is full',
    body: 'As many guests as this server allows are already watching. Try again in a while.',
  },
  disabled: {
    title: 'Watching in a browser is turned off',
    body: 'This server does not offer it right now. Ask the person sharing about it.',
  },
  limited: {
    title: 'Too many attempts',
    body: 'Wait a minute, then try again.',
  },
  unreachable: {
    title: 'Can’t reach the stream',
    body: 'Check your internet connection, then try again.',
  },
  ended: (show) => ({
    title: 'The stream has ended',
    body: show
      ? `${show.nickname} stopped sharing, or ended the link. Thanks for watching.`
      : 'The person sharing stopped, or ended the link.',
  }),
  lost: {
    title: 'The connection was lost',
    body: 'It could not be restored. Check your internet connection, then try again.',
  },
  retry: 'Try again',
  stage: {
    title: (show) => `${show.nickname}’s screen on ${show.serverName}`,
    waiting: (show) => `Connected. Waiting for ${show.nickname}’s picture…`,
    watching: (show) => `Watching ${show.nickname}’s screen.`,
    paused: (show) =>
      `${show.nickname}’s picture stopped. The stream ends if ${show.nickname} doesn’t share again within a minute.`,
    reconnecting: 'The connection was lost. Reconnecting…',
    sound: 'Turn on sound',
  },
  controls: {
    group: 'Playback',
    mute: 'Mute',
    unmute: 'Unmute',
    volume: 'Volume',
    fullscreen: 'Full screen',
    exitFullscreen: 'Exit full screen',
    pictureInPicture: 'Picture in picture',
  },
  licenses: 'Third-party licenses',
};
