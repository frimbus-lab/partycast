## Install

Download the file for your system below. PartyCast builds are not code-signed, so
your system warns you the first time:

- **Windows** (`PartyCast-*-win-x64.exe` for Intel and AMD, `-win-arm64.exe` for
  Windows on Arm): Microsoft Defender SmartScreen says "Windows protected your
  PC". Choose **More info**, then **Run anyway**.
- **macOS** (`PartyCast-*-mac-arm64.dmg` for Apple silicon, `-mac-x64.dmg` for Intel):
  open the dmg, drag PartyCast to Applications, then open it once from
  **System Settings → Privacy & Security → Open Anyway**.
- **Linux**, x64: `sudo apt install ./PartyCast-*-linux-amd64.deb` on Debian
  and Ubuntu, `sudo dnf install ./PartyCast-*-linux-x86_64.rpm` on Fedora,
  `sudo pacman -U PartyCast-*-linux-x86_64.pkg.tar.zst` on Arch Linux; or make
  `PartyCast-x86_64.AppImage` executable (`chmod +x`) and run it.

Step by step, with each distribution's commands and what to do if macOS calls the
app damaged:
[docs/install.md](https://github.com/frimbus-lab/partycast/blob/main/docs/install.md).

## Updating

PartyCast on Windows and as a Linux AppImage updates itself from this page. On macOS,
and from a Linux deb, rpm or pacman package, it tells you when a new version is out,
and you download it here and install it the same way. `SHA256SUMS.txt`
lists every file's checksum.
The `*-third-party-notices.txt` files hold the license texts of the third-party code
PartyCast bundles.
