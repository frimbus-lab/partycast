// English messages for finding things: the quick switcher, the User Settings search, and
// the extra words each setting can be found by (settings/search/catalog.ts). The words
// are what people type, not a translation of another language's list.

import type { SettingId } from '../settings/search/setting-ids';

export const findEn = {
  switcher: {
    title: 'Switch to a channel, server or setting',
    label: 'Channel, server or setting',
    placeholder: 'Where to? Type a channel, server or setting',
    prefixes:
      'Start with # for text channels, ! for voice channels, * for servers, > for settings.',
    results: 'Results',
    empty: 'Nothing matches.',
    server: 'Server',
    voice: 'voice channel',
    setting: 'Settings · {section}',
    unread: 'unread',
  },
  settingsSearch: {
    label: 'Search settings',
    placeholder: 'Search settings',
    results: 'Settings found',
    count: { one: '{count} setting found', other: '{count} settings found' },
    none: 'No settings found',
    labels: {
      linkedDevices: 'Your devices',
      serverNotifications: 'Notifications for each server',
    },
    hidden: {
      theme:
        'While PartyCast matches the system’s mode you pick a dark and a light theme. Turn this off to pick one theme.',
      schemeThemes: 'Turn this on to pick a dark and a light theme that follow the system.',
      pushKey: 'The key is for push to talk and push to mute: choose one of them first.',
      releaseDelay: 'The release delay is for push to talk: choose it first.',
      soundVolume: 'Turn on the sounds to change their volume.',
      automaticUpdates:
        'This copy of PartyCast does not update itself; this section says how to update it.',
    },
  },
  settingWords: {
    nickname: 'name, display name, username, nick',
    picture: 'avatar, photo, profile picture, image, pfp',
    linkedDevices: 'devices, sessions, computers, sign out, log out, rename device',
    linkDevice: 'link, pair, QR code, new computer, add device, second device, sync',
    followSystem: 'dark mode, light mode, night mode, system theme, automatic theme',
    theme: 'colours, colors, skin, look, dark, light',
    darkTheme: 'dark mode, night',
    lightTheme: 'light mode, day',
    accent: 'colour, color, highlight',
    uiFont: 'font, typeface, typography',
    codeFont: 'monospace, code blocks, font',
    textSize: 'font size, zoom, bigger text, smaller text, scale',
    density: 'compact, cozy, spacing, padding',
    motion: 'animations, reduced motion, accessibility',
    themeFiles: 'import theme, export theme, custom theme, json',
    fonts: 'custom font, add font, install font',
    microphone: 'mic, input device, headset, recording',
    speaker: 'output, headphones, audio device, sound output',
    camera: 'webcam, video, cam',
    cameraBlur: 'background blur, blurry background, bokeh, privacy, hide my room, webcam',
    inputMode: 'voice activity, push to talk, PTT, push to mute, open mic, VAD',
    pushKey: 'PTT key, hotkey, keybind, push to talk key, mute key',
    releaseDelay: 'PTT delay, hold, cut off, tail',
    sounds: 'chimes, join sound, leave sound, beeps',
    soundVolume: 'chime volume, loudness',
    serverNotifications: 'mute server, alerts, mentions, notify, unmute',
    shortcuts: 'hotkeys, keybinds, keys, keyboard',
    language: 'idioma, locale, translation, English, Portuguese',
    closeToTray: 'tray, minimize, background, keep running, system tray',
    checkUpdates: 'update, new version, upgrade',
    automaticUpdates: 'auto update, background updates',
    logs: 'bug report, debug, log file, diagnostics',
    recoveryPhrase:
      'backup, seed, twelve words, 12 words, restore, recover account, lost device, 2FA',
    version: 'about, build, release',
  } satisfies Readonly<Record<SettingId, string>>,
} as const;
