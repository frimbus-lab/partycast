// Linked devices of one person on fake servers, each with the whole sibling machinery of
// the main process wired as `start-servers.ts` wires it: its own seed, registry,
// directory, sessions, step-up dialog, server service and sibling service, storage in
// memory and the clock vitest fakes. Tests drive inbox signals and read what arrived.

import { createHash, randomBytes } from 'node:crypto';

import { fc } from '@fast-check/vitest';
import { siblingPublicKeys } from '@partycast/identity';
import { vi } from 'vitest';

import { checkNickname } from '../../shared/nickname';
import type { Settings } from '../../shared/settings';
import { DeviceDirectory } from '../devices/directory';
import { serializeDirectory } from '../devices/directory-file';
import { RevocationQueue } from '../devices/queue';
import { DeviceService } from '../devices/service';
import { DeviceSessions } from '../devices/sessions';
import { type StepUpQuestion, StepUpService } from '../devices/step-up';
import { memberPublicKey, proveStepUp, signMemberContext } from '../member-keys';
import { openTrust } from '../phrase/setup';
import type { ProfileHandlers } from '../profile/handlers';
import { NetworkAllowlist } from '../servers/allowlist';
import { RateLimit } from '../servers/rate-limit';
import { ServerRegistry } from '../servers/registry';
import { ServerService } from '../servers/service';
import { openSiblings } from '../siblings/setup';
import { networkOf } from './device-service';
import { MemoryFile } from './devices';
import type { FakeServer } from './fake-server';
import { MemoryStorage } from './servers';
import { ScriptedConfirmations } from './service';
import { settings as settingsArbitrary } from './settings';
import { DeviceIdentityKeys } from './sibling-identity';

/** The clock, read when called, so vitest's fake timers installed later are the ones used. */
const clock = {
  now: () => Date.now(),
  setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
const now = () => Math.floor(Date.now() / 1000);

/** The default profile as a settings store and profile handlers keep it, in memory. */
export class FakeProfile {
  nickname = '';
  picture: string | null = null;
  readonly files = new Map<string, Uint8Array>();
  private readonly base = fc.sample(settingsArbitrary, { numRuns: 1, seed: 3 })[0] as Settings;

  readonly settings = {
    get: (): Settings => ({
      ...this.base,
      profile: { ...this.base.profile, nickname: this.nickname, picture: this.picture },
    }),
  };

  readonly handlers: Pick<
    ProfileHandlers,
    'setNickname' | 'setPicture' | 'removePicture' | 'picture'
  > = {
    setNickname: (nickname) => {
      const check = typeof nickname === 'string' ? checkNickname(nickname) : undefined;
      if (typeof nickname !== 'string' || (nickname.trim() !== '' && !check?.ok)) {
        return Promise.reject(new TypeError('A nickname breaks the rules'));
      }
      this.nickname = check?.ok ? check.nickname : '';
      return Promise.resolve(this.settings.get());
    },
    setPicture: (bytes) => {
      if (!(bytes instanceof Uint8Array)) {
        return Promise.reject(new TypeError('A picture is bytes'));
      }
      const digest = createHash('sha256').update(bytes).digest('hex');
      this.files.set(digest, bytes);
      this.picture = digest;
      return Promise.resolve(this.settings.get());
    },
    removePicture: () => {
      this.picture = null;
      return Promise.resolve(this.settings.get());
    },
    picture: (digest) =>
      Promise.resolve(
        this.picture !== null && (digest === undefined || digest === this.picture)
          ? (this.files.get(this.picture) ?? null)
          : null,
      ),
  };
}

/** A step-up dialog that records each question and answers `answer`. */
function scriptedStepUp(seed: Uint8Array, network: ReturnType<typeof networkOf>) {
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

/** A registry of the servers `on`, this device's key a member of each. */
async function joined(seed: Uint8Array, world: readonly FakeServer[], on: readonly FakeServer[]) {
  const registry = await ServerRegistry.load(new MemoryStorage());
  for (const server of on) {
    const keyId = server.devices.enroll(memberPublicKey(seed, server.fingerprint), 1);
    const { origin, fingerprint, key, name } = server;
    await registry.save({ origin, fingerprint, key, name, addedAt: world.indexOf(server), keyId });
  }
  return registry;
}

/** Files in memory, by name, created when first asked for. */
function memoryFiles() {
  const files = new Map<string, MemoryFile>();
  const storage = (name: string) => {
    const file = files.get(name) ?? new MemoryFile();
    files.set(name, file);
    return file;
  };
  return { files, storage };
}

/** The device service and the server service of the device `seed` on `registry`. */
async function deviceParts(
  seed: Uint8Array,
  world: readonly FakeServer[],
  registry: ServerRegistry,
) {
  const network = networkOf(world);
  const changed = vi.fn();
  const sign = (context: Parameters<typeof signMemberContext>[1]) =>
    signMemberContext(seed, context);
  const sessions = new DeviceSessions({ network, sign, registry, now, onRevoked: changed });
  const { stepUp, asked, confirm } = scriptedStepUp(seed, network);
  const self = siblingPublicKeys(seed);
  const { files, storage } = memoryFiles();
  const directory = await DeviceDirectory.open({ storage: storage('devices.json'), self, now });
  const queue = await RevocationQueue.open({
    storage: storage('revocations.json'),
    clock,
    deliver: () => Promise.resolve('done'),
    onChange: changed,
  });
  const forget = (origin: string) => registry.remove(origin);
  const parts = { network, registry, directory, sessions, stepUp, queue, forget, changed };
  const servers = serverService(registry, network, sign);
  const devices = new DeviceService(parts);
  return { ...parts, self, asked, confirm, files, storage, servers, devices };
}

function serverService(
  registry: ServerRegistry,
  network: ReturnType<typeof networkOf>,
  sign: ConstructorParameters<typeof ServerService>[0]['sign'],
) {
  return new ServerService({
    ...{ registry, network, sign, now },
    allowlist: new NetworkAllowlist([]),
    confirm: new ScriptedConfirmations(),
    openedByUser: () => true,
    inspectLimit: new RateLimit(10, 60_000),
  });
}

/** One device of the person, a member of each server of `on`, alone in its directory. */
export async function siblingDevice(world: readonly FakeServer[], on: readonly FakeServer[]) {
  const seed = new Uint8Array(randomBytes(32));
  const registry = await joined(seed, world, on);
  const parts = await deviceParts(seed, world, registry);
  const { network, directory, sessions, stepUp, devices, servers, changed, storage } = parts;
  const profile = new FakeProfile();
  const trust = await openTrust({ profile: '', directory, late: {}, clock, storage });
  const synced = await openSiblings({
    ...{ registry, servers, changed, clock, storage },
    recovery: trust,
    profile: '',
    keys: new DeviceIdentityKeys(seed),
    devices: { network, directory, sessions, stepUp, service: devices },
    settings: profile.settings,
    profileHandlers: profile.handlers,
    inboxNetwork: network,
  });
  devices.observe(synced.sync);
  return { ...parts, seed, profile, trust, ...synced };
}

export type SiblingDevice = Awaited<ReturnType<typeof siblingDevice>>;

/** Records each of `devices` in every other's directory, with its key ids where it is. */
export async function link(devices: readonly SiblingDevice[]): Promise<void> {
  for (const device of devices) {
    for (const other of devices.filter((d) => d !== device)) {
      const keyIds = Object.fromEntries(
        other.registry.list().flatMap((e) => (e.keyId === undefined ? [] : [[e.origin, e.keyId]])),
      );
      const { deviceId, signKey, boxKey } = other.self;
      const label = other.directory.self.label;
      await device.directory.addSibling({
        deviceId,
        signKey,
        boxKey,
        label,
        linkedBy: null,
        linkedAt: 7,
        keyIds,
      });
    }
  }
}

/** Lets every promise settle: a turn of the real event loop, which vitest does not fake. */
export async function flush(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Moves the fake clock by `ms`, letting what each timer starts settle on the way. */
export async function settle(ms = 0): Promise<void> {
  await flush();
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

/** `device` reads its inbox on `server`, as after a `ready`, and lets it settle. */
export async function receive(device: SiblingDevice, server: FakeServer): Promise<void> {
  device.sync.inbox(server.origin);
  await settle(2_000);
  await device.receiver.settled(server.origin);
  await settle();
}

/** A directory file for a device of `seed` alone, for tests that start from one. */
export function directoryOf(seed: Uint8Array): string {
  const self = siblingPublicKeys(seed);
  return serializeDirectory({
    self: { ...self, label: null, linkedBy: null, linkedAt: 5 },
    siblings: [],
  });
}
