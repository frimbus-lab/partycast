import { join } from 'node:path';

import { privateStorage } from '../document';
import type { Confirmations } from './confirmations';
import { fetchNetwork, type ServerNetwork } from './network';
import { RateLimit } from './rate-limit';
import { type ServerEntry, ServerRegistry } from './registry';
import { type ServerAllowlist, ServerService } from './service';
import type { MemberSigner, SignedIn } from './sign-in';

/** `inspect` calls the renderer may make: a person pastes a few links, not dozens. */
const INSPECT_LIMIT = { calls: 10, windowMs: 60_000 };

export interface OpenServersOptions {
  /** The profile directory (`userData`); the registry is `servers.json` in it. */
  readonly profile: string;
  readonly sign: MemberSigner;
  readonly allowlist: ServerAllowlist;
  readonly confirm: Confirmations;
  readonly openedByUser: (link: string) => boolean;
  readonly network?: ServerNetwork;
  /** Hears each session on a server that lists devices; see `ServerServiceOptions`. */
  readonly signedIn?: (origin: string, token: string) => void;
  /** Hears every session obtained; see `ServerServiceOptions`. */
  readonly obtained?: (origin: string, signedIn: SignedIn) => void;
  /** Hears each sign-in on a joined server as it starts; see `ServerServiceOptions`. */
  readonly obtaining?: (origin: string, signingIn: Promise<unknown>) => void;
  /** Hears each server joined and left; see `ServerServiceOptions`. */
  readonly joined?: (origin: string) => void;
  readonly left?: (entry: ServerEntry) => void;
}

/** Loads the registry, allows every registered server, and returns the service. */
export async function openServers(options: OpenServersOptions): Promise<ServerService> {
  const registry = await loadRegistry(join(options.profile, 'servers.json'));
  for (const server of registry.list()) {
    options.allowlist.addServer(server.origin);
  }
  return new ServerService({
    ...options,
    registry,
    network: options.network ?? fetchNetwork(),
    inspectLimit: new RateLimit(INSPECT_LIMIT.calls, INSPECT_LIMIT.windowMs),
    now: () => Math.floor(Date.now() / 1000),
  });
}

/**
 * The registry in `file`. One this version cannot read is moved aside, not overwritten
 * (`ServerRegistry.load`); errors reading the file stop start-up.
 */
async function loadRegistry(file: string): Promise<ServerRegistry> {
  try {
    return await ServerRegistry.load(privateStorage(file));
  } catch (cause) {
    throw new Error(`Could not load the server registry ${file}`, { cause });
  }
}
