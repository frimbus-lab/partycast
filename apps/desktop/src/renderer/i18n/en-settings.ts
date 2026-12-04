// English messages of the window's title bar, the User Settings and one's profile on a
// server (ADR 0011).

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
    appGroup: 'App Settings',
    sections: {
      profile: 'My Profile',
      devices: 'Devices',
      appearance: 'Appearance',
      voice: 'Voice & Video',
      notifications: 'Notifications',
      keybinds: 'Keybinds',
      language: 'Language',
      window: 'Window',
      updates: 'Updates',
      advanced: 'Advanced',
    },
    profile: {
      nickname: 'Default nickname',
      nicknameHint:
        'Every server shows it unless you set another nickname for that server. Leave it empty to type one each time you join.',
      save: 'Save',
      saved: 'Saved.',
      saveFailed: 'The nickname was not saved. Try again.',
      picture: 'Profile picture',
      pictureHint:
        'Every server shows it unless you choose another picture for that server. PartyCast keeps the centre square, 512 pixels wide.',
      choosePicture: 'Choose a picture…',
      removePicture: 'Remove picture',
      unconfirmed: {
        nickname:
          'PartyCast could not read your default nickname, so it is not sending it to your servers.',
        picture:
          'PartyCast could not read your default picture, so it is not sending it to your servers.',
        both: 'PartyCast could not read your default nickname and picture, so it is not sending them to your servers.',
        noNickname:
          'You have no default nickname now. Set one, or keep none: servers keep the nickname they show, and joining asks you for one.',
        noPicture:
          'You have no default picture now. Choose one, or keep none: servers that use your default picture will stop showing a picture.',
        hasNickname: 'Your default nickname is now {nickname}. Keep it, or change it.',
        hasPicture: 'Keep the default picture shown here, or choose another.',
        keepOne: 'Keep it and use it everywhere',
        keepBoth: 'Keep these and use them everywhere',
        editNickname: 'Change nickname',
        failed: 'Your default profile was not kept. Try again.',
      },
      pictureProblem: {
        tooLarge: 'That picture is too large: use one of at most 5 MB and 4096 × 4096 pixels.',
        notPicture: 'That file is not a PNG, JPEG or WebP picture.',
        unreadable: 'That picture could not be read. It may be damaged.',
        failed: 'The picture was not changed. Try again.',
      },
    },
    appearance: {
      theme: 'Theme',
      dark: 'Dark',
      light: 'Light',
      followSystem: 'Match the system’s light or dark mode',
      darkTheme: 'Dark theme',
      lightTheme: 'Light theme',
      remove: 'Remove {name}',
      failed: 'The appearance was not changed. Try again.',
      tweaks: 'Adjustments',
      accent: 'Accent colour',
      accentReset: 'Use the theme’s',
      uiFont: 'Text font',
      codeFont: 'Code font',
      fontTheme: 'The theme’s ({family})',
      fontSystem: 'The system’s',
      textSize: 'Text size',
      percent: '{value}%',
      density: 'Density',
      densityTheme: 'The theme’s ({density})',
      cozy: 'Cozy',
      compact: 'Compact',
      motion: 'Motion',
      motionSystem: 'Reduce it when the system asks',
      motionAlways: 'Always reduce it',
      files: 'Theme files',
      import: 'Import a theme…',
      export: 'Export this theme…',
      exported: 'Theme saved.',
      fileFailed: 'The theme file could not be read or saved. Try again.',
      invalid: 'This file is not a PartyCast theme it can use:',
      imported: 'Imported {name}.',
      contrastWarning: {
        one: '{count} colour pair is below the WCAG AA contrast, so some text may be hard to read:',
        other:
          '{count} colour pairs are below the WCAG AA contrast, so some text may be hard to read:',
      },
      contrastPair: '{foreground} on {background}: {actual}:1, needs {ratio}:1',
      fonts: 'Your fonts',
      fontsHint:
        'Add WOFF2, TrueType or OpenType files from this computer, up to 10 MB each. PartyCast never loads fonts from the internet.',
      noFonts: 'No fonts added yet.',
      addFont: 'Add a font…',
      removeFont: 'Remove {family}',
      fontProblem: {
        tooLarge: 'That font is larger than 10 MB.',
        notFont: 'That file is not a WOFF2, TrueType or OpenType font.',
        unreadable: 'That font file is damaged and could not be read.',
        noFamily: 'That font has no family name PartyCast can use.',
        tooMany: 'You have added 40 fonts, the most PartyCast keeps. Remove one first.',
      },
    },
    voice: {
      lede: 'The microphone, speakers and camera PartyCast uses in voice chat. “System default” follows your operating system.',
      microphone: 'Microphone',
      speaker: 'Speakers',
      camera: 'Camera',
      systemDefault: 'System default',
      unnamed: 'Device {number}',
      notConnected: '{label} (not connected)',
      missing: '{label} is not connected, so PartyCast uses the system default until it is.',
      denied: {
        microphone:
          'PartyCast may not use your microphone, so it cannot name your microphones. Allow it in your system’s privacy settings, then open this section again.',
        speaker:
          'Speakers are named only once PartyCast may use your microphone. Allow it in your system’s privacy settings, then open this section again.',
        camera:
          'PartyCast may not use your camera, so it cannot name your cameras. Allow it in your system’s privacy settings, then open this section again.',
      },
      unknown: 'Unnamed device',
      loading: 'Looking for your devices…',
      failed: 'The device was not changed. Try again.',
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
      about: 'About PartyCast',
      version: 'Version',
      versionUnknown: 'Unknown',
      settingsFormat: 'Settings file format: version {version}',
      identity: 'Identity',
      identityProtected: 'Your identity on this device is protected by the system keyring.',
      identityUnprotected:
        'No system keyring was found, so your identity is stored unencrypted on this device. Anyone who can read your files can act as you on your servers.',
      identityFailed: 'Your device identity could not be loaded. Restart PartyCast to try again.',
    },
  },
  profile: {
    open: 'Your profile here…',
    title: 'Your profile on {server}',
    nickname: 'Nickname',
    nicknameFollows: 'Your default nickname, {nickname}.',
    nicknameNoDefault: '{nickname}. You have no default nickname to use instead.',
    setNickname: 'Set a nickname for this server',
    nicknameLabel: 'Nickname on this server',
    nicknameHint: 'Up to 32 characters. Only this server sees it.',
    picture: 'Picture',
    pictureFollows: 'Your default picture.',
    pictureNoDefault: 'Your default picture. You have none, so this server shows your initials.',
    choosePicture: 'Choose a picture for this server…',
    useDefault: 'Use my default',
    useDefaultNone: 'Use my default (no picture)',
    nicknamePaused:
      'Your default nickname is paused until you keep it in My Profile, so this server keeps {nickname}.',
    picturePaused:
      'Your default picture is paused until you keep it in My Profile, so this server keeps the picture it has.',
    defaultPaused: 'Using your default again is paused until you keep it in My Profile.',
    pictureRefused:
      '{server} did not take the picture you chose when joining, so it shows your default picture.',
    pictureRefusedNone:
      '{server} did not take the picture you chose when joining. You have no default picture, so it shows your initials.',
    pictureRefusedPaused:
      '{server} did not take the picture you chose when joining. It gets your default picture once you keep one in My Profile.',
    pictureNotSent:
      'The picture you chose when joining could not be sent to {server}. Choose it again in Your profile here.',
    nicknameTaken:
      'Someone on {server} already uses your default nickname, so it keeps the one you have there. Choose another in Your profile here.',
    saved: 'Saved.',
    failed: 'Your profile here was not changed. Try again.',
    syncFailed: 'Your default profile could not be sent to this server. {reason}',
    done: 'Done',
  },
} as const;
