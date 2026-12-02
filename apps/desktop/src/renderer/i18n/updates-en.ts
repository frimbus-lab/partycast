// English messages of updates and the window's background behaviour (ADR 0014): the
// Updates and Window sections of the User Settings, the title bar and the updater window.

export const updatesEn = {
  lede: 'PartyCast updates only from its releases on GitHub. Checking sends nothing about you.',
  version: 'Version',
  channel: 'Release channel',
  stable: 'Stable',
  lastChecked: 'Last checked',
  never: 'Not yet',
  latest: 'Newest version',
  upToDate: 'PartyCast is up to date.',
  checking: 'Checking for updates…',
  available: 'Version {version} is available.',
  downloading: 'Downloading version {version}… {percent}%',
  ready: 'Version {version} is ready. It installs when you restart PartyCast or next quit it.',
  installing: 'Installing the update…',
  checkFailed: 'PartyCast could not check for updates. Check your connection, then try again.',
  downloadFailed: 'The update could not be downloaded. Try again.',
  installFailed:
    'Version {version} could not be installed. Restart PartyCast to try again, or download it from its release page.',
  check: 'Check for updates',
  update: 'Update',
  restart: 'Restart to update',
  download: 'Download',
  releaseNotes: 'Release notes on GitHub',
  automatic: 'Update automatically',
  automaticHint:
    'Downloads new versions in the background and installs them when PartyCast starts or restarts, never during a call.',
  manualMac:
    'On macOS, PartyCast tells you when a new version is out, and you install it yourself: download it from its release page and replace the app in Applications.',
  manualPackage:
    'PartyCast was installed with your package manager, so it tells you when a new version is out, and you install it the same way: download the package for your system from its release page and install it over this one.',
  unavailable:
    'This copy of PartyCast cannot check for updates. Download new versions from the releases page.',
  openReleases: 'Open the releases page',
  development: 'Updates are off in development builds.',
  failed: 'The setting was not changed. Try again.',
  window: {
    closeToTray: 'Keep PartyCast running when I close the window',
    closeToTrayHint:
      'PartyCast stays in the notification area, or the menu bar on macOS, so calls and notifications keep going. Quit it from there. Where the desktop has no system tray, closing the window quits PartyCast.',
  },
  titleBar: {
    restart: 'Restart to update',
    available: 'Update available',
  },
  launch: {
    checking: 'Checking for updates…',
    downloading: 'Downloading update {percent}%',
    installing: 'Installing…',
    openNow: 'Open now, update later',
  },
} as const;
