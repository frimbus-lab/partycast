// The servers this device has joined, persisted as `servers.json` in the profile.

import { fingerprint, isFingerprint, isOrigin } from '@partycast/identity';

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

/** Where the registry is kept; the production adapter is a private file in `userData`. */
export interface RegistryStorage {
  /** The stored text, or `undefined` if nothing has been stored yet. */
  read(): Promise<string | undefined>;
  /** Replaces the stored text atomically. */
  write(text: string): Promise<void>;
}

const VERSION = 1;

/** The stored registry is not one this version can read: damaged, or from a newer version. */
export class UnrecognizedRegistryError extends Error {
  override readonly name = 'UnrecognizedRegistryError';
}

export class ServerRegistry {
  /** Serializes writes, so the file always holds the latest complete registry. */
  private queue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  private constructor(
    private entries: ReadonlyMap<string, ServerEntry>,
    private readonly storage: RegistryStorage,
  ) {}

  /**
   * Loads the registry. Stored text this version does not recognize throws
   * `UnrecognizedRegistryError`; it is never overwritten here.
   */
  static async load(storage: RegistryStorage): Promise<ServerRegistry> {
    const text = await storage.read();
    const entries = text === undefined ? [] : parseRegistry(text);
    return new ServerRegistry(new Map(entries.map((entry) => [entry.origin, entry])), storage);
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
    const run = this.queue.then(async () => {
      const next = change(new Map(this.entries));
      await this.storage.write(serializeRegistry([...next.values()]));
      this.entries = next;
      for (const listener of this.listeners) {
        listener();
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/** The registry file's text for `entries`. */
export function serializeRegistry(entries: readonly ServerEntry[]): string {
  return `${JSON.stringify({ version: VERSION, servers: entries }, null, 2)}\n`;
}

/** The entries in a registry file. Throws unless every part of it is valid. */
export function parseRegistry(text: string): ServerEntry[] {
  const value = parseJson(text);
  const { version, servers } = isRecord(value) ? value : {};
  if (version !== VERSION || !Array.isArray(servers) || !servers.every(isServerEntry)) {
    throw new UnrecognizedRegistryError('Unrecognized server registry file');
  }
  if (new Set(servers.map((entry) => entry.origin)).size !== servers.length) {
    throw new UnrecognizedRegistryError('Server registry lists an origin twice');
  }
  return servers.map(({ origin, fingerprint, key, name, addedAt, keyId, signedOut }) =>
    withPatch({ origin, fingerprint, key, name, addedAt }, { keyId, signedOut }),
  );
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

function isServerEntry(value: unknown): value is ServerEntry {
  if (!isRecord(value)) {
    return false;
  }
  const { origin, fingerprint: pinned, key, name, addedAt, keyId, signedOut } = value;
  return (
    (keyId === undefined || isWireInteger(keyId)) &&
    (signedOut === undefined || signedOut === true) &&
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof pinned === 'string' &&
    isFingerprint(pinned) &&
    typeof key === 'string' &&
    keyMatches(key, pinned) &&
    typeof name === 'string' &&
    isWireInteger(addedAt)
  );
}

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** Whether `key` is a well-formed public key whose fingerprint is `pinned`. */
export function keyMatches(key: string, pinned: string): boolean {
  try {
    return fingerprint(key) === pinned;
  } catch {
    return false;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new UnrecognizedRegistryError('Server registry is not JSON');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
