// English messages of the window's title bar and the User Settings (ADR 0011).

export const enSettings = {
  titleBar: {
    shortcuts: 'Keyboard shortcuts',
  },
  settings: {
    title: 'User Settings',
    open: 'User Settings',
    sectionsLabel: 'Settings sections',
    close: 'Close settings',
    escape: 'Esc',
    sections: {
      profile: 'My Profile',
      appearance: 'Appearance',
      voice: 'Voice & Video',
      notifications: 'Notifications',
      keybinds: 'Keybinds',
      language: 'Language',
      advanced: 'Advanced',
    },
    profile: {
      nickname: 'Default nickname',
      nicknameHint:
        'Fills in your nickname when you join a server. Leave it empty to type one each time.',
      save: 'Save',
      saved: 'Saved.',
      saveFailed: 'The nickname was not saved. Try again.',
      picture: 'Profile picture',
      pictureLater:
        'Profile pictures arrive in a later version. Until then, people see your initials.',
    },
    appearance: {
      theme: 'Theme',
      dark: 'Dark',
      light: 'Light',
      failed: 'The theme was not changed. Try again.',
    },
    voice: {
      later:
        'Choosing your microphone, speakers and camera arrives with voice chat. PartyCast asks for the microphone and camera only then.',
    },
    notifications: {
      lede: 'How each server notifies you on this device. A channel can follow its server or choose its own level from its menu.',
      none: 'Join a server to choose how it notifies you.',
      level: 'Notifications for {server}',
    },
    keybinds: {
      lede: 'These shortcuts work anywhere in PartyCast. Changing them comes in a later version.',
    },
    language: {
      label: 'Language',
      system: 'Same as system ({language})',
      failed: 'The language was not changed. Try again.',
    },
    advanced: {
      logs: 'Logs',
      logsHint: 'Warnings and errors from PartyCast, to attach to a bug report.',
      openLogs: 'Open logs folder',
      logsFailed: 'The logs folder could not be opened.',
      about: 'About this device’s settings',
      version: 'Settings version',
    },
  },
} as const;
