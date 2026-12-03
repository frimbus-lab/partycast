// The bundle a host builds for the device it links (identity §15.4): its own device and
// key ids, its other siblings, each server with the invitation made there, the default
// profile and the settings. Key ids go by server fingerprint, as the guest pins them.

import type { DirectoryDevice, RecoveryKeys, SiblingDevice } from '../devices/directory-file';
import type { Bundle, BundleDevice, KeyIds } from './bundle';
import { MAX_BUNDLE_DEVICES } from './bundle';
import type { Invited } from './invitations';
import { isDeviceLabel, type WireDevice } from './messages';
import type { SharedProfile } from './share';

export interface BundleParts {
  readonly guest: WireDevice;
  readonly invited: readonly Invited[];
  readonly shared: SharedProfile;
}

/** The bundle for `guest`, from the host's directory. */
export function hostBundle(
  ports: {
    readonly directory: {
      readonly self: DirectoryDevice;
      readonly siblings: readonly SiblingDevice[];
      readonly recovery?: RecoveryKeys | undefined;
    };
  },
  { guest, invited, shared }: BundleParts,
): Bundle {
  const keysOf = keyIdsByFingerprint(invited);
  const { self, siblings } = ports.directory;
  const own = Object.fromEntries(
    invited.flatMap(({ entry }) =>
      entry.keyId === undefined ? [] : [[entry.origin, entry.keyId]],
    ),
  );
  const devices = siblings
    .filter((sibling) => sibling.deviceId !== guest.deviceId && sibling.revokedAt === undefined)
    .slice(0, MAX_BUNDLE_DEVICES)
    .map((sibling): BundleDevice => {
      const { linkedBy, linkedAt } = sibling;
      return { ...described(sibling), linkedBy, linkedAt, keys: keysOf(sibling.keyIds) };
    });
  const servers = invited.map(({ entry, invitation }) => {
    const { origin, fingerprint, key, name } = entry;
    return { origin, fingerprint, key, name, ...(invitation ? { invitation } : {}) };
  });
  const picture = shared.picture ? { picture: shared.picture.length } : {};
  const { recovery } = ports.directory;
  return {
    ...(recovery ? { recovery: { key: recovery.key, boxKey: recovery.boxKey } } : {}),
    from: { ...described(self), keys: keysOf(own) },
    devices,
    servers,
    profile: { ...shared.profile, ...picture },
    settings: shared.settings,
  };
}

/** Maps key ids by origin to key ids by the fingerprint of an invited server. */
function keyIdsByFingerprint(invited: readonly Invited[]) {
  const fingerprints = new Map(invited.map(({ entry }) => [entry.origin, entry.fingerprint]));
  return (byOrigin: Readonly<Record<string, number>>): KeyIds =>
    Object.fromEntries(
      Object.entries(byOrigin).flatMap(([origin, id]) => {
        const fingerprint = fingerprints.get(origin);
        return fingerprint ? [[fingerprint, id]] : [];
      }),
    );
}

/** A device's wire fields; a stored name the guest would refuse travels as none. */
function described({ deviceId, label, signKey, boxKey }: WireDevice): WireDevice {
  return { deviceId, label: isDeviceLabel(label) ? label : null, signKey, boxKey };
}
