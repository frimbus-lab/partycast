// The sibling keys of a device of `seed`, as `DeviceIdentity` offers them, for tests
// that run without Electron's safe storage.

import type { SiblingPayload } from '@partycast/identity';

import { openFromSelf, openSibling, type SiblingChecks, sealSibling } from '../sibling-keys';
import type { SiblingKeys } from '../siblings/setup';

export class DeviceIdentityKeys implements SiblingKeys {
  constructor(private readonly seed: Uint8Array) {}

  readonly seal: SiblingKeys['seal'] = (message) => sealSibling(this.seed, message);

  readonly open = (wire: string, checks: SiblingChecks): SiblingPayload =>
    openSibling(this.seed, wire, checks);

  readonly openFromSelf = (purpose: string, sealed: string) =>
    openFromSelf(this.seed, purpose, sealed);
}
