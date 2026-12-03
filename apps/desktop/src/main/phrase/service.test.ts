// The recovery phrase as the main window drives it: flows one at a time, changes after a
// native question, typed states, and nothing the bridge returns or sends carrying a word,
// a recovery key, a commitment or a snapshot.

import {
  decodePhrase,
  recoveryCommitment,
  recoveryPublicKeys,
  siblingPublicKeys,
} from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhraseProgress } from '../../shared/recovery-phrase';
import { MemoryFile } from '../test-support/devices';
import { FakeServer } from '../test-support/fake-server';
import { clock, type PhraseDevice, phraseDevice, writer } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { phraseHandlers } from './handlers';
import { PhraseNudges } from './nudges';
import { stateOn } from './on-server';
import { PhraseSecret } from './secret';
import { RecoveryPhraseService } from './service';
import { ServerStates } from './states';
import type { PhraseQuestion } from './text';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const now = () => Math.floor(Date.now() / 1000);
/** A fixed phrase, so what is looked for in the answers never depends on chance. */
const WORDS = 'letter army path animal flash duck captain course merit good glove bus';

function named(name: string, origin: string): FakeServer {
  const server = new FakeServer(origin);
  Object.assign(server, { name });
  return server;
}

async function serviceOf(device: PhraseDevice) {
  const states = new ServerStates({
    read: (entry) => stateOn(device, entry),
    clock,
    queued: () => false,
  });
  const nudges = await PhraseNudges.open(new MemoryFile(), now());
  const progress: PhraseProgress[] = [];
  const questions: PhraseQuestion[] = [];
  const changed = vi.fn();
  const service = new RecoveryPhraseService({
    ...{
      screens: device.screens,
      flows: device.flows,
      trust: device.trust,
      servers: device.servers,
    },
    ...{ states, nudges, directory: device.directory, stepUp: device.stepUp, now, changed },
    confirm: (question) => Promise.resolve(questions.push(question) > 0),
    announce: device.announce,
    progress: (p) => progress.push(p),
  });
  return { service, handlers: phraseHandlers(service), progress, questions, changed };
}

/** Every string inside `value`, however deep. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(strings);
  }
  return [];
}

describe('what the main window receives', () => {
  it('never carries a word, a recovery key, a commitment or a snapshot', async () => {
    const amigos = named('Os Amigos', 'https://amigos.example.com');
    const games = named('Jogos', 'https://games.example.com');
    const device = await phraseDevice([amigos, games], [amigos, games]);
    vi.spyOn(PhraseSecret, 'generate').mockImplementation(() =>
      PhraseSecret.fromWords(WORDS.split(' ')),
    );
    const { handlers, progress } = await serviceOf(device);
    device.screens.respond = writer();
    const answers: unknown[] = [
      await handlers.create(),
      await handlers.status(),
      await handlers.check(),
    ];
    await settle();
    answers.push(await handlers.status(), progress, device.progress.mock.calls);
    const keys = recoveryPublicKeys(decodePhrase(WORDS));
    const words = WORDS.split(' ');
    const pairs = words.slice(1).map((word, index) => `${words[index]} ${word}`);
    const long = [
      ...pairs,
      keys.key,
      keys.boxKey,
      ...[amigos, games].map((s) => recoveryCommitment(s.fingerprint, keys.key)),
      ...[amigos, games].map((s) => s.phrase.phraseOf(1).snapshot ?? WORDS),
    ];
    const leaves = strings(answers);
    expect(leaves.length).toBeGreaterThan(0);
    expect(
      leaves.filter((text) => words.includes(text) || long.some((l) => text.includes(l))),
    ).toEqual([]);
    expect(answers[0]).toBe('done');
    expect(device.trust.trusted).toEqual(keys);
  });
});

describe('flows', () => {
  it('run one at a time: another start brings the window to the front', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    const { service } = await serviceOf(device);
    let release: (() => void) | undefined;
    device.screens.respond = () => ({ action: 'cancel' });
    const slow = {
      ...device.flows,
      check: () =>
        new Promise<'done'>((resolve) => {
          release = () => resolve('done');
        }),
    };
    Object.assign(device.flows, slow);
    const first = service.run('check');
    expect(await service.run('create')).toBe('busy');
    expect(device.screens.focused).toBe(1);
    release?.();
    expect(await first).toBe('done');
    expect(device.screens.closed).toBe(1);
  });

  it('checks typed words against the trusted key, and says when there is none', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    const { handlers } = await serviceOf(device);
    expect(await handlers.check()).toBe('done');
    expect(device.screens.views).toEqual([{ screen: 'checked', result: 'noRecoveryKey' }]);
    await device.trust.adoptOwn(recoveryPublicKeys(decodePhrase(WORDS)));
    await settle();
    const asked = amigos.received.devices.length + amigos.received.session.length;
    device.screens.respond = writer({
      enter: () => ({ action: 'words', words: WORDS.split(' ') }),
    });
    await handlers.check();
    device.screens.respond = writer({
      enter: () => ({ action: 'words', words: [...Array(11).fill('abandon'), 'about'] }),
    });
    await handlers.check();
    const results = device.screens.views.flatMap((v) => (v.screen === 'checked' ? [v.result] : []));
    expect(results).toEqual(['noRecoveryKey', 'matches', 'doesNotMatch']);
    expect(amigos.received.devices.length + amigos.received.session.length).toBe(asked);
  });
});

describe('a change another device made', () => {
  /** Laptop made a first phrase while this device exists: it waits on the server. */
  async function pending() {
    const amigos = new FakeServer('https://amigos.example.com');
    const laptop = await phraseDevice([amigos], [amigos]);
    const desktop = await phraseDevice([amigos], [amigos]);
    laptop.screens.respond = writer();
    await laptop.flows.create();
    const keys = laptop.trust.trusted;
    const from = siblingPublicKeys(laptop.seed);
    await desktop.directory.addSibling({
      ...from,
      label: 'Laptop',
      linkedBy: null,
      linkedAt: 1,
      keyIds: {},
    });
    await desktop.trust.received({ recovery: keys }, from.deviceId, now());
    return { amigos, laptop, desktop, keys, ...(await serviceOf(desktop)) };
  }

  it('is trusted and approved with one confirmation, from the commitment computed here', async () => {
    const { amigos, desktop, keys, handlers, service } = await pending();
    expect(amigos.phrase.phraseOf(1).pending?.action).toBe('set');
    expect((await service.status()).pendingChange).toMatchObject({
      device: 'Laptop',
      removal: false,
    });
    expect(await handlers.confirmChange()).toBe('done');
    expect(desktop.asked).toEqual([
      {
        action: 'recoveryPhrase',
        question: { kind: 'trustChange', device: 'Laptop', removal: false, approve: [amigos.name] },
      },
    ]);
    expect(desktop.trust.trusted).toEqual(keys);
    expect(amigos.phrase.phraseOf(1).commitment).toBe(
      recoveryCommitment(amigos.fingerprint, keys?.key ?? ''),
    );
  });

  it('changes nothing when the person declines the confirmation, and can be declined', async () => {
    const { amigos, desktop, handlers } = await pending();
    desktop.confirm.answer = false;
    expect(await handlers.confirmChange()).toBe('cancelled');
    expect(desktop.trust.trusted).toBeNull();
    expect(amigos.phrase.phraseOf(1).pending).not.toBeNull();
    expect(await handlers.declineChange()).toBe('done');
    expect(await handlers.declineChange()).toBe('nothing');
    expect(desktop.trust.pending).toBeNull();
  });

  it('can be cancelled on the servers from any device, after a question', async () => {
    const { amigos, handlers, questions } = await pending();
    expect(await handlers.cancelPending()).toBe('done');
    expect(questions).toEqual([{ kind: 'cancel', servers: [amigos.name] }]);
    expect(amigos.phrase.phraseOf(1).pending).toBeNull();
    expect(await handlers.cancelPending()).toBe('nothing');
  });

  it('is approved by `approve` only once this device trusts the same keys', async () => {
    const { amigos, desktop, keys, handlers } = await pending();
    expect(await handlers.approve()).toBe('nothing');
    await desktop.trust.adoptOwn(keys);
    expect(await handlers.approve()).toBe('done');
    expect(amigos.phrase.phraseOf(1).commitment).toBe(
      recoveryCommitment(amigos.fingerprint, keys?.key ?? ''),
    );
  });
});

describe('removing the phrase', () => {
  it('waits on each server, trusts none from now and tells the siblings', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    const { handlers } = await serviceOf(device);
    expect(await handlers.remove()).toBe('nothing');
    device.screens.respond = writer();
    await device.flows.create();
    expect(await handlers.remove()).toBe('done');
    expect(amigos.phrase.phraseOf(1).pending?.action).toBe('remove');
    expect(device.trust.trusted).toBeNull();
    expect(device.announce).toHaveBeenLastCalledWith(null);
  });
});

describe('the handlers', () => {
  it('ignore a suggestion or an origin that is not one, and log a failure by name only', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const device = await phraseDevice([amigos], [amigos]);
    const { handlers, changed } = await serviceOf(device);
    await handlers.dismissNudge('everything');
    await handlers.updated('javascript:alert(1)');
    expect(changed).not.toHaveBeenCalled();
    await handlers.updated(amigos.origin);
    expect(changed).toHaveBeenCalledTimes(1);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    Object.assign(device.flows, { create: () => Promise.reject(new Error(`leaked ${WORDS}`)) });
    expect(await handlers.create()).toBe('cancelled');
    expect(errors.mock.calls.flat().join(' ')).not.toContain('leaked');
    errors.mockRestore();
  });
});
