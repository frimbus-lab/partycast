# Installing PartyCast

Download PartyCast from the
[releases page](https://github.com/frimbus-lab/partycast/releases), choosing
the file for your system. Every release lists each file's SHA-256 checksum in
`SHA256SUMS.txt`; to check a download, run `sha256sum <file>` (Linux),
`shasum -a 256 <file>` (macOS) or `Get-FileHash <file>` (Windows PowerShell)
and compare the result with its line there.

PartyCast's builds are not code-signed, so Windows and macOS warn you the first
time you open them ([ADR 0014](adr/0014-updates-and-the-tray.md)). The steps
below get past those warnings once; updates do not bring them back on Windows.

## Windows

1. Download `PartyCast-<version>-win-x64.exe` and open it.
2. Microsoft Defender SmartScreen says "Windows protected your PC". Choose
   **More info**, then **Run anyway**.
3. PartyCast installs for your user account and starts.

It updates itself from then on: see [Updates](#updates).

## macOS

Download the dmg for your Mac: `PartyCast-<version>-mac-arm64.dmg` for Apple
silicon (M1 and later), `PartyCast-<version>-mac-x64.dmg` for Intel. The zip
files on the release page exist for update metadata; install from the dmg.

1. Open the dmg and drag PartyCast to Applications.
2. Open PartyCast from Applications. macOS says Apple could not verify that it
   is free of malware, and offers only **Done** or **Move to Trash**. Choose
   **Done**.
3. Open **System Settings → Privacy & Security**, scroll to the message about
   PartyCast, and choose **Open Anyway**, then confirm with your password.
   On macOS 14 and earlier, you can instead Control-click (right-click)
   PartyCast in Applications, choose **Open**, then **Open** again.

macOS remembers the choice; you do this once per installed version.

### "PartyCast is damaged and can't be opened"

PartyCast is ad-hoc signed. With an intact signature, macOS shows the warning
in step 2, not this one. This message means the app's signature no longer
matches its files, which happens when the app is copied or unpacked by a tool
that drops parts of it, such as a third-party unarchiver opening the zip.

1. Move PartyCast to the Trash, download the dmg again, and install it as
   above, dragging from the dmg in Finder.
2. Only if the message stays, and only for a dmg you downloaded from the
   releases page and checked against `SHA256SUMS.txt`, remove macOS's
   download quarantine from the installed app in Terminal:

   ```sh
   xattr -dr com.apple.quarantine /Applications/PartyCast.app
   ```

   This tells macOS to skip its check for this app entirely, so never do it
   for a copy from anywhere else.

## Linux

1. Download `PartyCast-x86_64.AppImage` and keep it where you want it to stay,
   such as `~/Applications`, in a folder you can write to.
2. Make it executable and run it:

   ```sh
   chmod +x PartyCast-x86_64.AppImage
   ./PartyCast-x86_64.AppImage
   ```

Run from the AppImage, PartyCast updates itself, replacing the file under the
same name, so a launcher or shortcut pointing at it keeps working. It cannot
update an AppImage in a folder it may not write to: it then says the update
could not be installed, and you can download the new file by hand. Copies not
run as an AppImage cannot check for updates; they point you to the releases
page. Closing its window keeps it
in the system tray where the desktop has one (KDE, most panels, GNOME with the
AppIndicator extension, which Ubuntu ships); without one, closing quits.

## Updates

PartyCast checks GitHub Releases for new versions, and nowhere else.
**User Settings → Updates** shows your version, the last check and the newest
version, with its release notes, a **Check for updates** button, and
**Update automatically**, which is on unless you turn it off.

- **Windows and the Linux AppImage**: with automatic updates on, PartyCast
  checks when it starts, downloads a new version and restarts into it, and
  while it runs it downloads new versions in the background. A downloaded
  version installs when you next open PartyCast from the tray, the dock or its
  shortcut while its window is hidden, or when you quit it; never during a call
  or while you have an unsent message or draft: then the title bar shows
  **Restart to update**. If a download at start takes long, **Open now,
  update later** opens PartyCast and lets it finish in the background. With automatic updates off, it shows
  **Update available**, and nothing downloads until you choose **Update**.
- **macOS**: PartyCast shows **Update available** when a version is out.
  **Download** opens its release page; install it as above, replacing the app
  in Applications. macOS installs updates automatically only for apps signed
  with an Apple Developer ID, which PartyCast does not use.
