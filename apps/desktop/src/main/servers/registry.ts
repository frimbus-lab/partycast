// The servers this device has joined, persisted as `servers.json` in the profile.

import { fingerprint as fingerprintOf } from '@partycast/identity';
import { z } from 'zod';

import { type Document, type DocumentStorage, documentFormat, openDocument } from '../document';
import { fingerprint, origin, wireInteger } from '../document-fields';
import { Serial } from '../serial';

/** A joined server, as stored. `key` is the server's public key, pinned with `fingerprint`. */
export interface ServerEntry {
  readonly origin: string;
  readonly fingerprint: string;
  /** The server's `ed25519:` public key, whose fingerprint is `fingerprint`. */
  readonly key: string;
  /** Community name from the discovery document when the server was last joined. */
  readonly name: string;
  /** Unix seconds when this device first joined. */
  readonly addedAt: number;
  /**
   * This device's key id on the server (identity §11, `Device.id`), learned from
   * `GET /me/devices` at each sign-in; absent until then, or on servers without devices.
   */
  readonly keyId?: number;
  /**
   * The server revoked this device's key (`4009`, `403 device_revoked`): the app no longer
   * signs in to it until the device is linked again. Absent: not signed out.
   */
  readonly signedOut?: true;
}

/** What `ServerRegistry.patch` may change in an entry. */
export interface EntryPatch {
  readonly keyId?: number | undefined;
  readonly signedOut?: true | undefined;
}

const entry = z
  .object({
    origin,
    fingerprint,
    key: z.string(),
    name: z.string(),
    addedAt: wireInteger,
    keyId: wireInteger.exactOptional(),
    signedOut: z.literal(true).exactOptional(),
  })
  .refine(({ key, fingerprint: pinned }) => keyMatches(key, pinned), 'not the pinned key');

interface RegistryContents {
  readonly servers: readonly ServerEntry[];
}

/** `servers.json`. A file this version cannot read is set aside, never overwritten. */
export const registryFile = documentFormat<RegistryContents>({
  name: 'server registry',
  version: 1,
  schema: z.object({
    servers: z
      .array(entry)
      .refine(
        (servers) => new Set(servers.map((server) => server.origin)).size === servers.length,
        'an origin listed twice',
      ),
  }),
});

export class ServerRegistry {
  /** Writes run in order, so the file always holds the latest complete registry. */
  private readonly serial = new Serial();
  private readonly listeners = new Set<() => void>();

  private constructor(
    private entries: ReadonlyMap<string, ServerEntry>,
    private readonly document: Document<RegistryContents>,
  ) {}

  /**
   * Loads the registry. One this version cannot read is moved aside, and the app starts
   * with no servers: the device seed still holds every identity, so servers can be
   * joined again.
   */
  static async load(storage: DocumentStorage): Promise<ServerRegistry> {
    const document = await openDocument(storage, registryFile);
    const entries = document.stored?.servers ?? [];
    return new ServerRegistry(new Map(entries.map((entry) => [entry.origin, entry])), document);
  }

  /** Every server, in the order they were first joined. */
  list(): readonly ServerEntry[] {
    return [...this.entries.values()].sort((a, b) => a.addedAt - b.addedAt);
  }

  get(origin: string): ServerEntry | undefined {
    return this.entries.get(origin);
  }

  /** Adds `entry`, or replaces the entry with its origin, once it is stored. */
  save(entry: ServerEntry): Promise<void> {
    return this.update((entries) => entries.set(entry.origin, entry));
  }

  /**
   * Changes the entry for `origin`, once stored; a field set to `undefined` is removed.
   * Nothing happens if the server is no longer joined.
   */
  patch(origin: string, change: EntryPatch): Promise<void> {
    return this.update((entries) => {
      const entry = entries.get(origin);
      return entry ? entries.set(origin, withPatch(entry, change)) : entries;
    });
  }

  /** Removes the entry for `origin`, once that is stored. */
  remove(origin: string): Promise<void> {
    return this.update((entries) => {
      entries.delete(origin);
      return entries;
    });
  }

  /** Calls `listener` after each change is stored, until the returned function is called. */
  observe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stores a changed copy of the entries, then makes it current; writes run in order. */
  private update(change: (entries: Map<string, ServerEntry>) => Map<string, ServerEntry>) {
    return this.serial.run(async () => {
      const next = change(new Map(this.entries));
      await this.document.write({ servers: [...next.values()] });
      this.entries = next;
      for (const listener of this.listeners) {
        listener();
      }
    });
  }
}

/** `entry` with `change` applied, leaving out fields that are `undefined`. */
function withPatch(entry: ServerEntry, change: EntryPatch): ServerEntry {
  const { keyId, signedOut, ...rest } = { ...entry, ...change };
  return {
    ...rest,
    ...(keyId === undefined ? {} : { keyId }),
    ...(signedOut ? { signedOut } : {}),
  };
}

/** Whether `key` is a well-formed public key whose fingerprint is `pinned`. */
export function keyMatches(key: string, pinned: string): boolean {
  try {
    return fingerprintOf(key) === pinned;
  } catch {
    return false;
  }
}
