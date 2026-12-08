// This person's devices as this device knows them (ADR 0032): itself and, once linking
// exists, its siblings, with their sibling keys and key ids. Main process only: device
// ids and sibling keys are the same on every server, so none of this goes to a server
// outside a sealed payload, nor to the renderer.
//
// The directory is never the identity: that is the seed. A missing directory is created,
// and a damaged one is set aside and started again with this device alone, which the seed
// re-derives; siblings come back when they next write (linking, a later change).

import type { SiblingPublicKeys } from '@partycast/identity';

import { type Document, type DocumentStorage, openDocument } from '../document';
import { Serial } from '../serial';
import {
  type DirectoryContents,
  type DirectoryDevice,
  directoryFile,
  type RecoveryKeys,
  type SiblingDevice,
} from './directory-file';

export interface OpenDirectoryOptions {
  /** Where the directory is kept; the production adapter is a private file in the profile. */
  readonly storage: DocumentStorage;
  /** This device's public sibling keys, derived from the seed. */
  readonly self: SiblingPublicKeys;
  /** Unix seconds. */
  readonly now: () => number;
}

export class DeviceDirectory {
  private readonly serial = new Serial();

  private constructor(
    private contents: DirectoryContents,
    private readonly document: Document<DirectoryContents>,
  ) {}

  /**
   * Loads the directory, creating it, or starting it again if it is damaged or describes
   * another seed's keys; the file it cannot use is set aside.
   */
  static async open(options: OpenDirectoryOptions): Promise<DeviceDirectory> {
    const { storage, self } = options;
    const document = await openDocument(storage, directoryFile);
    const { stored } = document;
    if (stored && isOurs(stored.self, self)) {
      return new DeviceDirectory(stored, document);
    }
    if (stored) {
      console.warn('The device directory belongs to another seed; starting it again');
      await storage.setAside();
    }
    const contents = { self: newSelf(self, options.now()), siblings: [] };
    await document.write(contents);
    return new DeviceDirectory(contents, document);
  }

  get self(): DirectoryDevice {
    return this.contents.self;
  }

  get siblings(): readonly SiblingDevice[] {
    return this.contents.siblings;
  }

  /** The device with `deviceId`, this one or a sibling. */
  find(deviceId: string): DirectoryDevice | SiblingDevice | undefined {
    const { self, siblings } = this.contents;
    return self.deviceId === deviceId ? self : siblings.find((s) => s.deviceId === deviceId);
  }

  /** Renames a device it lists, once stored. */
  rename(deviceId: string, label: string | null): Promise<void> {
    return this.change(({ self, siblings, ...rest }) => ({
      ...rest,
      self: self.deviceId === deviceId ? { ...self, label } : self,
      siblings: siblings.map((s) => (s.deviceId === deviceId ? { ...s, label } : s)),
    }));
  }

  /**
   * Adds a sibling, or replaces the one with its device id, once stored: linking learns
   * it. A device id that is this device's own is ignored.
   */
  addSibling(sibling: SiblingDevice): Promise<void> {
    return this.change(({ self, siblings, ...rest }) => ({
      ...rest,
      self,
      siblings:
        sibling.deviceId === self.deviceId
          ? siblings
          : [...siblings.filter((s) => s.deviceId !== sibling.deviceId), sibling],
    }));
  }

  /** Records that this device was linked: its name, the device that linked it, and when. */
  linked(link: Pick<DirectoryDevice, 'label' | 'linkedBy' | 'linkedAt'>): Promise<void> {
    return this.change((contents) => ({ ...contents, self: { ...contents.self, ...link } }));
  }

  /** Records a sibling's key id on `origin`, or forgets it with `undefined`, once stored. */
  setKeyId(deviceId: string, origin: string, keyId: number | undefined): Promise<void> {
    return this.change((contents) => ({
      ...contents,
      siblings: contents.siblings.map((s) =>
        s.deviceId === deviceId ? { ...s, keyIds: withKeyId(s.keyIds, origin, keyId) } : s,
      ),
    }));
  }

  /** The recovery phrase's public keys, if this device was told of a phrase. */
  get recovery(): RecoveryKeys | undefined {
    return this.contents.recovery;
  }

  /** Records the recovery phrase's public keys, or that there is none, once stored. */
  setRecovery(recovery: RecoveryKeys | null): Promise<void> {
    return this.change(({ recovery: _, ...contents }) =>
      recovery === null ? contents : { ...contents, recovery },
    );
  }

  /**
   * The siblings this device still accepts messages from and seals to: those not
   * revoked. A sibling that is revoked stays listed, for the device list.
   */
  get current(): readonly SiblingDevice[] {
    return this.contents.siblings.filter((s) => s.revokedAt === undefined);
  }

  /** The signing key of a current sibling, by device id; `undefined` for any other. */
  signKeyOf(deviceId: string): string | undefined {
    return this.current.find((s) => s.deviceId === deviceId)?.signKey;
  }

  /**
   * Records that a sibling was revoked at `at` (Unix seconds), once stored: it is no
   * longer accepted nor sealed to. An earlier record is kept.
   */
  revoke(deviceId: string, at: number): Promise<void> {
    return this.change((contents) => ({
      ...contents,
      siblings: contents.siblings.map((s) =>
        s.deviceId === deviceId && s.revokedAt === undefined ? { ...s, revokedAt: at } : s,
      ),
    }));
  }

  /** Stores a changed copy, then makes it current; changes run one at a time, in order. */
  private change(next: (contents: DirectoryContents) => DirectoryContents): Promise<void> {
    return this.serial.run(async () => {
      const contents = next(this.contents);
      await this.document.write(contents);
      this.contents = contents;
    });
  }
}

function withKeyId(keyIds: Readonly<Record<string, number>>, origin: string, keyId?: number) {
  const { [origin]: _, ...rest } = keyIds;
  return keyId === undefined ? rest : { ...rest, [origin]: keyId };
}

/** Whether `stored` describes this device's keys. */
function isOurs(stored: DirectoryDevice, self: SiblingPublicKeys): boolean {
  const { deviceId, signKey, boxKey } = stored;
  return deviceId === self.deviceId && signKey === self.signKey && boxKey === self.boxKey;
}

function newSelf(self: SiblingPublicKeys, now: number): DirectoryDevice {
  const { deviceId, signKey, boxKey } = self;
  return { deviceId, label: null, signKey, boxKey, linkedBy: null, linkedAt: now };
}
