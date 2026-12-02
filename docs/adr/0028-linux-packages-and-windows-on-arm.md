# 28. Linux packages and Windows on Arm

- **Status:** Accepted
- **Date:** 2026-12-01
- **Amends:** [ADR 0014](0014-updates-and-the-tray.md), its desktop packages and
  how each copy installs updates

## Context

The 1.0 scope promises Windows 10 22H2 and 11 on x64 and arm64, and Linux as
AppImage, deb, rpm and pacman ([roadmap](../roadmap.md)). ADR 0014 shipped
Windows x64, macOS and a Linux AppImage, and left Linux outside an AppImage
unable even to check for updates.

electron-builder 26 builds the three Linux packages with fpm. For each it
writes `resources/package-type` (`deb`, `rpm` or `pacman`) and `app-update.yml`
into the app, and lists the packages in `latest-linux.yml` beside the AppImage.
electron-updater 6.8 reads that file at run time and, for those formats, picks
an updater that downloads the new package and installs it as root through
`pkexec`, `sudo` or a similar prompt: `dpkg -i` then `apt-get install -f`, or
`apt install --allow-unauthenticated --allow-downgrades`, `dnf`, `zypper` or
`pacman -U`. Our packages are not signed, so that would install an unsigned
package as root, prompted for by the app itself, behind the package manager's
back as far as its policy goes (holds, pinned versions, transactions,
snapshots).

For Windows, electron-builder by default puts every architecture into one
installer, which doubles each x64 download and update, as ADR 0014 noted. With
`nsis.buildUniversalInstaller: false` it builds one installer per
architecture. Both share one `latest.yml`, and electron-updater 6.8 takes the
file whose name holds its own `process.arch` (`findFile` in its providers).

## Decision

### Packages

- Linux, x86-64 only: the AppImage, a deb, an rpm and a pacman package
  (`.pkg.tar.zst`, compressed as Arch's own are), all from one
  electron-builder run. The packages install into `/opt/PartyCast`, link
  `partycast` into `/usr/bin`, and install `partycast.desktop`, whose
  `MimeType` makes PartyCast the `partycast://` handler, with the icon in the
  hicolor sizes. Their scripts (`apps/desktop/build/linux`) also leave an
  upgrade's link in place, which electron-builder's own template removes
  during an rpm upgrade.
- They depend on the libraries the Electron binary links, plus libnotify and
  xdg-utils. The deb and rpm only recommend what it loads when present:
  libsecret (the system keyring for the identity key, ADR 0003; without it
  the key is stored unprotected and the app says so), and PipeWire with the
  desktop portal (screen sharing on Wayland). The pacman package cannot list
  them as optional yet, since the fpm that electron-builder bundles drops
  them, so the install guide names them. Nothing is published to a package
  repository: the packages are release assets, like the rest.
- Windows: one NSIS installer for x64 and one for arm64, side by side in the
  release, with one `latest.yml`. An installed copy updates to its own
  architecture; an x64 copy running under emulation on Arm stays x64 until the
  person runs the arm64 installer over it.
- `SHA256SUMS.txt` and the third-party notices cover every file. Each package
  is installed and started before it is kept: the Linux ones in a container of
  Ubuntu 24.04, Debian stable, Fedora and Arch Linux, the Windows ones on x64
  and on Windows on Arm (`windows-11-arm`).

### Updating

- A deb, rpm or pacman install belongs to its package manager, so the app
  never installs updates there. It checks the feed like macOS does, says a
  version is out, and **Download** opens the release page; the person installs
  the new package with the same command as the first. Its install mode is a
  new `package`, which behaves as `manual` with its own text in the settings.
- The app tells the copies apart at run time by the file electron-builder
  writes, as electron-updater does: `resources/package-type` naming one of the
  three formats means `package`, whatever else is set. A copy updates itself
  as an AppImage only when `$APPIMAGE` is set and the executable lies inside
  the mount the AppImage runtime names in `$APPDIR`: both variables are
  inherited, so a package, or an unpacked copy, started from a terminal that
  another AppImage opened would otherwise take that AppImage for its own and
  overwrite it. Anything else on Linux stays `unavailable`.
- Where the person installs updates, the electron-updater adapter only checks:
  it neither downloads nor installs, and does not install on quit.
- electron-builder builds the AppImage before the packages, and only the
  packages write `package-type`, so the AppImage carries none; the container
  test checks that the AppImage still reports `automatic` and each package
  `package`.

## Consequences

- People on a deb, rpm or pacman install update by hand, as on macOS. An apt or
  dnf repository, or an AUR package, would make updates follow the system's;
  that needs signing keys and hosting, and is left for later.
- Releases carry three more Linux files and one more Windows installer, and the
  release, nightly and packaging pull requests take longer: building the rpm
  and pacman package needs `rpm` and `libarchive-tools` on the runner, and the
  container tests pull four distribution images.
- Native pieces must come for arm64 too. Today there are none: the app bundles
  no native Node modules. A native helper added later through `extraResources`
  needs a build for each Windows architecture, chosen with `${arch}` in its
  path.
