// The rest of the phrase's decisions: every native question declined, a removal another
// device made, a dismissed suggestion, a server that refuses a challenge, a task dropped
// or forgotten or replaced while it was delivered, a refusal that will not pass, and a
// window closed while words are shown or checked.

import { recoveryPublicKeys, siblingPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_DELAY_MS } from '../devices/queue';
import { failure } from '../servers/result';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { clock, type PhraseDevice, phraseDevice, writer } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { PhraseNudges } from './nudges';
import { approveOn, commitOn, commitOutcome, deliveryOf, stateOn } from './on-server';
import { PhraseQueue } from './queue';
import { PhraseSecret } from './secret';
import { RecoveryPhraseService } from './service';
import { ServerStates } from './states';
import { enterWords, writeDown } from './steps';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const now = () => Math.floor(Date.now() / 1000);
const KEYS = recoveryPublicKeys(new Uint8Array(16).fill(2));

async function serviceOf(device: PhraseDevice, answer = true) {
  const states = new ServerStates({
    read: (entry) => stateOn(device, entry),
    clock,
    queued: () => false,
  });
  const nudges = await PhraseNudges.open(new MemoryFile(), now());
  const changed = vi.fn();
  const service = new RecoveryPhraseService({
    ...{
      screens: device.screens,
      flows: device.flows,
      trust: device.trust,
      servers: device.servers,
    },
    ...{ states, nudges, directory: device.directory, stepUp: device.stepUp, now, changed },
    confirm: () => Promise.resolve(answer),
    announce: device.announce,
    progress: vi.fn(),
  });
  return { service, changed, nudges };
}

describe('native questions declined', () => {
  it('leave the phrase, an approval and a pending change as they were', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const laptop = await phraseDevice([amigos], [amigos]);
    const desktop = await phraseDevice([amigos], [amigos]);
    laptop.screens.respond = writer();
    await laptop.flows.create();
    await desktop.trust.adoptOwn(laptop.trust.trusted);
    desktop.confirm.answer = false;
    const { service } = await serviceOf(desktop, false);
    expect(await service.remove()).toBe('cancelled');
    expect(await service.approve()).toBe('cancelled');
    expect(await service.cancelPending()).toBe('cancelled');
    expect(amigos.phrase.phraseOf(1).pending?.action).toBe('set');
    expect(desktop.trust.trusted).toEqual(laptop.trust.trusted);
  });
});

describe('a removal another device made', () => {
  it('is trusted on confirming, with nothing to approve', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    await device.trust.adoptOwn(KEYS);
    const from = siblingPublicKeys(new Uint8Array(32).fill(6));
    await device.directory.addSibling({
      ...from,
      label: null,
      linkedBy: null,
      linkedAt: 1,
      keyIds: {},
    });
    await device.trust.received({ recovery: null }, from.deviceId, now());
    const { service } = await serviceOf(device);
    expect((await service.status()).pendingChange).toMatchObject({ device: null, removal: true });
    expect(await service.confirmChange()).toBe('done');
    expect(device.trust.trusted).toBeNull();
    expect(await service.confirmChange()).toBe('nothing');
  });
});

describe('suggestions', () => {
  it('are dismissed once, and the main window hears it', async () => {
    const device = await phraseDevice([], []);
    const { service, changed } = await serviceOf(device);
    await service.dismissNudge('week');
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('a server that refuses a challenge', () => {
  it('signs no proof, and the answer is its failure', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    await device.sessions.session(device.registry.list()[0] ?? amigos);
    amigos.answers.challenge = () => Promise.resolve({ status: 503, body: undefined });
    const pin = { origin: amigos.origin, fingerprint: amigos.fingerprint };
    const grant = device.stepUp.confirmed();
    expect((await commitOn(device, pin, KEYS, grant)).ok).toBe(false);
    expect((await approveOn(device, pin, KEYS, grant)).ok).toBe(false);
    expect(amigos.phrase.seen.size).toBe(0);
  });
});

describe('the retry queue', () => {
  it('drops a task that can never succeed, and forgets a server forgotten', async () => {
    const deliver = vi.fn(() => Promise.resolve('drop' as const));
    const queue = await PhraseQueue.open({
      storage: new MemoryFile(),
      clock,
      deliver,
      onChange: vi.fn(),
    });
    queue.start();
    const task = {
      origin: 'https://amigos.example.com',
      fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
      name: 'A',
    };
    await queue.add({ kind: 'snapshot', ...task });
    await queue.add({ kind: 'commit', ...task, keys: KEYS });
    await queue.forget('https://other.example.com');
    expect(queue.list()).toHaveLength(2);
    await queue.forget(task.origin);
    expect(queue.list()).toEqual([]);
    await queue.add({ kind: 'snapshot', ...task });
    await settle(60_000);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(queue.list()).toEqual([]);
    queue.stop();
  });
});

describe('a task replaced while it was delivered', () => {
  it('leaves the newer task alone in the queue, though the older one is to be retried', async () => {
    const task = {
      origin: 'https://amigos.example.com',
      fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
      name: 'A',
    };
    let queue: PhraseQueue | undefined;
    const deliver = vi.fn(async () => {
      await queue?.add({ kind: 'commit', ...task, keys: null });
      return 'retry' as const;
    });
    queue = await PhraseQueue.open({
      storage: new MemoryFile(),
      clock,
      deliver,
      onChange: vi.fn(),
    });
    await queue.add({ kind: 'commit', ...task, keys: KEYS });
    queue.start();
    await settle(FIRST_DELAY_MS);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(queue.list()).toMatchObject([{ kind: 'commit', keys: null, attempts: 1 }]);
    queue.stop();
  });
});

describe('a refusal that will not pass', () => {
  it('fails the commitment, and drops its task', () => {
    expect(commitOutcome(failure('banned'))).toBe('failed');
    expect(deliveryOf(failure('banned'))).toBe('drop');
  });
});

describe('writing a phrase down', () => {
  it('stops when the window is closed while the words are shown', async () => {
    const device = await phraseDevice([], []);
    device.screens.respond = () => ({ action: 'cancel' });
    const secret = PhraseSecret.generate();
    let next = 0;
    expect(await writeDown(device.screens, secret, (bound) => next++ % bound)).toBe(false);
    expect(device.screens.screens).toEqual(['words']);
    secret.erase();
  });

  it('stops when the window is closed while words are checked', async () => {
    const device = await phraseDevice([], []);
    device.screens.respond = writer({ confirm: () => ({ action: 'cancel' }) });
    const secret = PhraseSecret.generate();
    let next = 0;
    expect(await writeDown(device.screens, secret, (bound) => next++ % bound)).toBe(false);
    secret.erase();
  });
});

describe('typing words that are no phrase', () => {
  it('names the words, and asks again until the person stops', async () => {
    const device = await phraseDevice([], []);
    const replies = [{ action: 'words', words: ['abandon', 'nope'] } as const];
    device.screens.respond = () => replies.shift() ?? { action: 'cancel' };
    expect(await enterWords(device.screens, 'check')).toBeUndefined();
    const problems = device.screens.views.flatMap((v) => (v.screen === 'enter' ? [v.problem] : []));
    expect(problems).toEqual([
      null,
      { kind: 'unknownWords', words: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    ]);
  });
});
