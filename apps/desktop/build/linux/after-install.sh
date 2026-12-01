#!/bin/bash
# Runs as root after the deb, rpm or pacman package installs or upgrades PartyCast
# (electron-builder.yml): the deb's postinst, the rpm's %post, pacman's post_install and
# post_upgrade. Adapted from electron-builder's after-install template, with the paths
# written out, since pacman's post_upgrade receives this file unprocessed.
# shellcheck disable=SC2312 # the commands whose status is ignored are best-effort refreshes.

app=/opt/PartyCast
executable=partycast

# `partycast` on the PATH.
if type update-alternatives >/dev/null 2>&1; then
  # Remove an earlier link that does not go through update-alternatives.
  if [ -L "/usr/bin/$executable" ] && [ "$(readlink "/usr/bin/$executable")" != "/etc/alternatives/$executable" ]; then
    rm -f "/usr/bin/$executable"
  fi
  update-alternatives --install "/usr/bin/$executable" "$executable" "$app/$executable" 100 ||
    ln -sf "$app/$executable" "/usr/bin/$executable"
else
  ln -sf "$app/$executable" "/usr/bin/$executable"
fi

# Chromium's sandbox uses unprivileged user namespaces; only where they are unavailable
# does its helper need to be setuid root.
if [ -L /proc/self/ns/user ] && unshare --user true 2>/dev/null; then
  chmod 0755 "$app/chrome-sandbox" || true
else
  chmod 4755 "$app/chrome-sandbox" || true
fi

# The desktop entry registers PartyCast as the handler of partycast:// links.
if command -v update-mime-database >/dev/null 2>&1; then
  update-mime-database /usr/share/mime || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi

# Ubuntu 24.04 and later restrict unprivileged user namespaces through AppArmor; this
# profile lets PartyCast use them. AppArmor releases that cannot parse it (Ubuntu 22.04)
# do not need it, so it is skipped there.
if apparmor_status --enabled >/dev/null 2>&1; then
  profile_source="$app/resources/apparmor-profile"
  profile_target="/etc/apparmor.d/$executable"
  if apparmor_parser --skip-kernel-load --debug "$profile_source" >/dev/null 2>&1; then
    cp -f "$profile_source" "$profile_target"
    # Loading the profile makes no sense in a chroot, such as an image being built.
    if ! { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; } && command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser --replace --write-cache --skip-read-cache "$profile_target" || true
    fi
  else
    echo "Skipping PartyCast's AppArmor profile, which this AppArmor version does not support"
  fi
fi

exit 0
