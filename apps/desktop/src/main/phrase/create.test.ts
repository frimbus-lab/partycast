// Making a phrase through the secure window, with the window and the native dialog
// scripted: the words shown once, three asked back, one confirmation naming the servers,
// a commitment on each server that takes it, the keys trusted and told to siblings, and
// the secret erased. Replacing with the current phrase replaces it at once.

import {
  decodePhrase,
  recoveryCommitment,
  recoveryPublicKeys,
  verifyRecoveryChange,
} from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { type PhraseDevice, phraseDevice, writer } from '../test-support/phrase';
import { settle } from '../test-support/siblings';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

function world() {
  const amigos = new FakeServer('https://amigos.example.com');
  const games = new FakeServer('https://games.example.com');
  return { amigos, games, all: [amigos, games] };
}

/** The keys of the words the window showed last. */
const keysShown = (device: PhraseDevice) =>
  recoveryPublicKeys(decodePhrase(device.screens.words.join(' ')));

const commitmentOn = (server: FakeServer, member = 1) => server.phrase.phraseOf(member).commitment;

describe('making a phrase', () => {
  it('shows the words, checks three, commits them everywhere and trusts them', async () => {
    const { amigos, games, all } = world();
    const device = await phraseDevice(all, all);
    device.screens.respond = writer();
    expect(await device.flows.create()).toBe('done');
    const keys = keysShown(device);
    expect(device.screens.screens).toEqual(['intro', 'words', 'confirm', 'working', 'done']);
    expect(device.screens.words).toHaveLength(12);
    expect(device.asked).toEqual([
      {
        action: 'recoveryPhrase',
        question: { kind: 'commit', replacing: false, servers: [amigos.name, games.name] },
      },
    ]);
    expect(commitmentOn(amigos)).toBe(recoveryCommitment(amigos.fingerprint, keys.key));
    expect(commitmentOn(games)).toBe(recoveryCommitment(games.fingerprint, keys.key));
    expect(device.trust.trusted).toEqual(keys);
    expect(device.announce).toHaveBeenCalledWith(keys, undefined);
    expect(device.screens.views.at(-1)).toEqual({
      screen: 'done',
      servers: [
        { name: amigos.name, outcome: 'set' },
        { name: games.name, outcome: 'set' },
      ],
      replaced: false,
    });
  });

  it('asks again while the words typed back are wrong, and shows them again on request', async () => {
    const { all } = world();
    const device = await phraseDevice(all, all);
    let tries = 0;
    device.screens.respond = writer({
      confirm: (view, screens) => {
        tries += 1;
        if (tries === 1) {
          return { action: 'words', words: ['zoo', 'zoo', 'zoo'] };
        }
        if (tries === 2) {
          return { action: 'back' };
        }
        return {
          action: 'words',
          words:
            view.screen === 'confirm'
              ? view.positions.map((p) => screens.words[p]?.slice(0, 4).toUpperCase() ?? '')
              : [],
        };
      },
    });
    expect(await device.flows.create()).toBe('done');
    const confirms = device.screens.views.filter((v) => v.screen === 'confirm');
    expect(confirms.map((v) => v.screen === 'confirm' && v.wrong)).toEqual([false, true, false]);
    expect(device.screens.screens.filter((s) => s === 'words')).toHaveLength(2);
  });

  it('registers nothing and trusts nothing when the person declines the confirmation', async () => {
    const { amigos, all } = world();
    const device = await phraseDevice(all, all);
    device.screens.respond = writer();
    device.confirm.answer = false;
    expect(await device.flows.create()).toBe('cancelled');
    expect(device.screens.screens.at(-1)).toBe('abandoned');
    expect(commitmentOn(amigos)).toBeNull();
    expect(device.trust.trusted).toBeNull();
    expect(device.announce).not.toHaveBeenCalled();
  });

  it('stops at once when the window is closed, before any word exists or after', async () => {
    const { all } = world();
    const device = await phraseDevice(all, all);
    device.screens.respond = () => ({ action: 'cancel' });
    expect(await device.flows.create()).toBe('cancelled');
    expect(device.screens.screens).toEqual(['intro']);
    device.screens.respond = writer({ confirm: () => ({ action: 'cancel' }) });
    expect(await device.flows.create()).toBe('cancelled');
    expect(device.trust.trusted).toBeNull();
    expect(device.asked).toEqual([]);
  });

  it('erases the secret whatever happens, and never shows words twice', async () => {
    const { all } = world();
    const device = await phraseDevice(all, all);
    const made: { isErased: boolean }[] = [];
    const generate = device.flows;
    device.screens.respond = writer();
    const { PhraseSecret } = await import('./secret');
    const spy = vi.spyOn(PhraseSecret, 'generate').mockImplementation(function (this: unknown) {
      spy.mockRestore();
      const secret = PhraseSecret.generate();
      made.push(secret);
      return secret;
    });
    expect(await generate.create()).toBe('done');
    expect(made).toHaveLength(1);
    expect(made[0]?.isErased).toBe(true);
  });

  it('says which servers wait, which are older and which are queued for later', async () => {
    const { amigos, games, all } = world();
    const old = new FakeServer('https://old.example.com');
    const device = await phraseDevice([...all, old], [...all, old]);
    old.recoveryFeature = false;
    amigos.devices.enroll('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 1);
    device.screens.respond = writer();
    games.answers.devices = () => Promise.resolve({ status: 503, body: undefined });
    expect(await device.flows.create()).toBe('done');
    const done = device.screens.views.at(-1);
    expect(done).toEqual({
      screen: 'done',
      servers: [
        { name: amigos.name, outcome: 'waits' },
        { name: games.name, outcome: 'queued' },
      ],
      replaced: false,
    });
    const queued = device.queue.list().map(({ kind, origin }) => ({ kind, origin }));
    expect(queued).toContainEqual({ kind: 'commit', origin: games.origin });
    delete games.answers.devices;
    await settle(60_000);
    expect(device.queue.list()).toEqual([]);
    expect(commitmentOn(games)).toBe(recoveryCommitment(games.fingerprint, keysShown(device).key));
  });
});

describe('replacing a phrase', () => {
  async function withPhrase() {
    const { amigos, games, all } = world();
    const device = await phraseDevice(all, all);
    device.screens.respond = writer();
    await device.flows.create();
    const old = device.screens.words.join(' ');
    device.screens.views.length = 0;
    device.asked.length = 0;
    return { amigos, games, device, old };
  }

  it('without the current phrase waits seven days on each server', async () => {
    const { amigos, device, old } = await withPhrase();
    expect(await device.flows.create()).toBe('done');
    const keys = keysShown(device);
    expect(device.screens.views[0]).toEqual({ screen: 'intro', replacing: true });
    expect(amigos.phrase.phraseOf(1).pending?.action).toBe('replace');
    expect(commitmentOn(amigos)).toBe(
      recoveryCommitment(amigos.fingerprint, recoveryPublicKeys(decodePhrase(old)).key),
    );
    expect(device.trust.trusted).toEqual(keys);
  });

  it('with the current phrase replaces it at once, and siblings get a proof by it', async () => {
    const { amigos, games, device, old } = await withPhrase();
    const before = device.trust.trusted;
    device.screens.respond = writer({
      intro: () => ({ action: 'current' }),
      enter: () => ({ action: 'words', words: old.split(' ') }),
    });
    expect(await device.flows.create()).toBe('done');
    const keys = keysShown(device);
    expect(commitmentOn(amigos)).toBe(recoveryCommitment(amigos.fingerprint, keys.key));
    expect(commitmentOn(games)).toBe(recoveryCommitment(games.fingerprint, keys.key));
    expect(amigos.phrase.phraseOf(1).pending).toBeNull();
    expect(amigos.devices.keysOf(1)).toHaveLength(1);
    const [, proof] = device.announce.mock.calls.at(-1) ?? [];
    expect(verifyRecoveryChange(before?.key ?? '', keys, proof ?? '')).toBe(true);
    expect(device.asked.at(-1)).toMatchObject({ question: { kind: 'replaceNow' } });
  });

  it('refuses typed words that are not the current phrase, without sending anything', async () => {
    const { amigos, device } = await withPhrase();
    let entered = 0;
    device.screens.respond = writer({
      intro: () => ({ action: 'current' }),
      enter: () => {
        entered += 1;
        return entered === 1
          ? { action: 'words', words: Array(11).fill('zoo').concat('wrong') }
          : { action: 'cancel' };
      },
    });
    const sessions = amigos.received.session.length;
    expect(await device.flows.create()).toBe('cancelled');
    expect(device.screens.views.filter((v) => v.screen === 'enter').at(-1)).toMatchObject({
      problem: { kind: 'notCurrent' },
    });
    expect(amigos.received.session.length).toBe(sessions);
  });
});
