// A DeviceService on test doubles: fake servers this device joined, storage in memory,
// a scripted step-up dialog and the real keys of a random seed.

import { randomBytes } from 'node:crypto';

import { siblingPublicKeys } from '@partycast/identity';
import { vi } from 'vitest';

import { deliverQueued } from '../devices/delivery';
import { DeviceDirectory } from '../devices/directory';
import { type SiblingDevice, serializeDirectory } from '../devices/directory-file';
import { RevocationQueue } from '../devices/queue';
import { DeviceService } from '../devices/service';
import { DeviceSessions } from '../devices/sessions';
import { type StepUpQuestion, StepUpService } from '../devices/step-up';
import { memberPublicKey, proveStepUp, signMemberContext } from '../member-keys';
import type { ServerNetwork } from '../servers/network';
import { ServerRegistry } from '../servers/registry';
import { MemoryFile } from './devices';
import type { FakeServer } from './fake-server';
import { MemoryStorage } from './servers';

export const NOW_MS = 1_700_000_000_000;

/** Routes each request to the fake server at its origin. */
export function networkOf(servers: readonly FakeServer[]): ServerNetwork {
  const at = (url: string) => {
    const server = servers.find((s) => url.startsWith(s.origin));
    if (!server) {
      throw new Error(`No server at ${url}`);
    }
    return server;
  };
  return {
    get: (url) => at(url).get(url),
    post: (url, body) => at(url).post(url, body),
    delete: (url, token) => at(url).delete(url, token),
    send: (request) => at(request.url).send(request),
  };
}

/** A registry of `servers`, each of which has this device's key as its member 1, 2… */
async function joinedRegistry(seed: Uint8Array, servers: readonly FakeServer[]) {
  const registry = await ServerRegistry.load(new MemoryStorage());
  for (const [index, server] of servers.entries()) {
    server.devices.enroll(memberPublicKey(seed, server.fingerprint), index + 1);
    const { origin, fingerprint, key, name } = server;
    await registry.save({ origin, fingerprint, key, name, addedAt: index });
  }
  return registry;
}

/**
 * A sibling this device linked, "Laptop", enrolled on `server` alone: its keys come from
 * its own seed, as a linked device's would.
 */
function linkedLaptop(
  server: FakeServer | undefined,
  enroll: (server: FakeServer, seed: Uint8Array) => number,
): SiblingDevice {
  const laptopSeed = randomBytes(32);
  const keyIds = server ? { [server.origin]: enroll(server, laptopSeed) } : {};
  const keys = siblingPublicKeys(laptopSeed);
  return { ...keys, label: 'Laptop', linkedBy: null, linkedAt: 7, keyIds };
}

/** A step-up service whose dialog records each question and answers `confirm.answer`. */
function scriptedStepUp(seed: Uint8Array, network: ServerNetwork) {
  const asked: StepUpQuestion[] = [];
  const confirm = { answer: true };
  const stepUp = new StepUpService({
    network,
    confirm: (question) => {
      asked.push(question);
      return Promise.resolve(confirm.answer);
    },
    sign: (context, step) => proveStepUp(seed, context, step),
  });
  return { stepUp, asked, confirm };
}

/**
 * This device, a member of each of `servers`; `enrollOther` adds another device there,
 * and `withLaptop` a sibling it linked, enrolled on the first server.
 */
export async function deviceServiceFor(
  servers: readonly FakeServer[],
  { withLaptop = false }: { readonly withLaptop?: boolean } = {},
) {
  const seed = new Uint8Array(randomBytes(32));
  const registry = await joinedRegistry(seed, servers);
  /** Adds another device's key to this person on `server`, as linking would. */
  const enrollOther = (server: FakeServer, otherSeed: Uint8Array = randomBytes(32)) =>
    server.devices.enroll(
      memberPublicKey(otherSeed, server.fingerprint),
      1 + servers.indexOf(server),
    );
  const laptop = withLaptop ? linkedLaptop(servers[0], enrollOther) : undefined;
  const network = networkOf(servers);
  const changed = vi.fn();
  const forget = vi.fn((origin: string) => registry.remove(origin));
  const sessions = new DeviceSessions({
    network,
    sign: (context) => signMemberContext(seed, context),
    registry,
    now: () => Math.floor(Date.now() / 1000),
    onRevoked: changed,
  });
  const { stepUp, asked, confirm } = scriptedStepUp(seed, network);
  const self = siblingPublicKeys(seed);
  const directoryText = serializeDirectory({
    self: { ...self, label: null, linkedBy: null, linkedAt: 5 },
    siblings: laptop ? [laptop] : [],
  });
  const storage = new MemoryFile(directoryText);
  const directory = await DeviceDirectory.open({ storage, self, now: () => 5 });
  const queue = await RevocationQueue.open({
    storage: new MemoryFile(),
    clock: { now: () => Date.now(), setTimeout, clearTimeout },
    deliver: (revocation) => deliverQueued({ network, sessions }, revocation, stepUp.confirmed()),
    onChange: changed,
  });
  queue.start();
  const parts = { network, registry, directory, sessions, stepUp, queue, forget, changed };
  const service = new DeviceService(parts);
  return { ...parts, seed, service, asked, confirm, enrollOther, laptop };
}
