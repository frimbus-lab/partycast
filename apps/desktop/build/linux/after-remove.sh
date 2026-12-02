#!/bin/bash
# Runs as root after the deb, rpm or pacman package removes PartyCast
# (electron-builder.yml): the deb's postrm, the rpm's %postun, pacman's post_remove.
# Adapted from electron-builder's after-remove template, which also runs during an
# upgrade, when rpm runs it after the new version's %post and so removed the link that
# had just been made: here an upgrade leaves everything in place.

app=/opt/PartyCast
executable=partycast

# The deb passes the action; the rpm passes how many versions remain (1 or more during an
# upgrade); pacman passes the removed version, and runs this on removal only.
case "$1" in
  upgrade | failed-upgrade | abort-install | abort-upgrade | disappear) exit 0 ;;
  *[!0-9]* | '') ;;
  *) if [ "$1" -ge 1 ]; then exit 0; fi ;;
esac

if type update-alternatives >/dev/null 2>&1; then
  update-alternatives --remove "$executable" "$app/$executable" || true
fi
# Without update-alternatives the link is ours; with it, a link it no longer manages.
if [ -L "/usr/bin/$executable" ] && [ ! -e "/usr/bin/$executable" ]; then
  rm -f "/usr/bin/$executable"
fi

# Forget the desktop entry, and with it the partycast:// handler.
if command -v update-mime-database >/dev/null 2>&1; then
  update-mime-database /usr/share/mime || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi

# The rpm owns PartyCast's files but not its folders, so rpm leaves them; they are
# empty now, unless something else put files there.
if [ -d "$app" ]; then
  find "$app" -depth -type d -empty -delete || true
fi

profile="/etc/apparmor.d/$executable"
if [ -f "$profile" ]; then
  # Unload it first, so it is not enforced until the next boot.
  if apparmor_status --enabled >/dev/null 2>&1 &&
    ! { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; } &&
    command -v apparmor_parser >/dev/null 2>&1; then
    apparmor_parser --remove "$profile" || true
  fi
  rm -f "$profile"
fi

exit 0
