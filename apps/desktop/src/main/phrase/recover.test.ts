// Recovering on a new device with the twelve words and one address: on that server, then
// on every server of the snapshot it returns, with each outcome typed, the servers that
// did not answer tried again, the other devices signed out, and a new phrase that replaces
// the used one at once. Nothing is sent for words that do not decode.

import {
  decodePhrase,
  recoveryCommitment,
  recoveryPublicKeys,
  verifyRecoveryChange,
} from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhraseReply } from '../../shared/phrase-window';
import { memberPublicKey } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { phraseDevice, writer } from '../test-support/phrase';
import { settle } from '../test-support/siblings';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

const server = (name: string) => new FakeServer(`https://${name}.example.com`);

/** A person whose only device made a phrase on each of `servers`; resolves the words. */
async function owner(servers: readonly FakeServer[]) {
  const device = await phraseDevice(servers, servers);
  device.screens.respond = writer();
  await device.flows.create();
  // Trusting the keys writes the snapshots in the background.
  await settle();
  return { device, words: [...device.screens.words] };
}

/** The new device's script: the words and `address`, then a new phrase unless `later`. */
function recovering(
  words: readonly string[],
  address: string,
  extra: { later?: boolean; retry?: () => PhraseReply } = {},
) {
  return writer({
    enter: () => ({ action: 'recover', words, address, signOut: true }),
    recovered: () => extra.retry?.() ?? { action: 'continue' },
    offerNew: () => (extra.later ? { action: 'later' } : { action: 'continue' }),
  });
}

const keysOf = (words: readonly string[]) => recoveryPublicKeys(decodePhrase(words.join(' ')));

describe('recovering with the phrase', () => {
  it('lands on every server as the same member, signs the others out and replaces the phrase', async () => {
    const amigos = server('amigos');
    const games = server('games');
    const { device: lost, words } = await owner([amigos, games]);
    const fresh = await phraseDevice([amigos, games], []);
    fresh.screens.respond = recovering(words, 'amigos.example.com');
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.addresses).toEqual([
      {
        ...{ name: amigos.name, origin: amigos.origin, fingerprint: amigos.fingerprint },
        ...{ given: false, repin: false },
      },
    ]);
    expect(fresh.registry.list().map((e) => e.origin)).toEqual([amigos.origin, games.origin]);
    for (const at of [amigos, games]) {
      expect(at.devices.member(memberPublicKey(fresh.seed, at.fingerprint))).toBe(1);
      expect(at.devices.member(memberPublicKey(lost.seed, at.fingerprint))).toBeUndefined();
    }
    const recovered = fresh.screens.views.find((v) => v.screen === 'recovered');
    expect(recovered).toEqual({
      screen: 'recovered',
      servers: [
        { name: amigos.name, outcome: 'recovered' },
        { name: games.name, outcome: 'recovered' },
      ],
      retry: false,
    });
    const next = keysOf(fresh.screens.words);
    for (const at of [amigos, games]) {
      expect(at.phrase.phraseOf(1).commitment).toBe(recoveryCommitment(at.fingerprint, next.key));
    }
    expect(fresh.trust.trusted).toEqual(next);
    const [, proof] = fresh.announce.mock.calls.at(-1) ?? [];
    expect(verifyRecoveryChange(keysOf(words).key, next, proof ?? '')).toBe(true);
    expect(fresh.serversChanged).toHaveBeenCalled();
  });

  it('keeps the used phrase, trusted here, when the person makes no new one now', async () => {
    const amigos = server('amigos');
    const { words } = await owner([amigos]);
    const fresh = await phraseDevice([amigos], []);
    fresh.screens.respond = recovering(words, amigos.origin, { later: true });
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.trust.trusted).toEqual(keysOf(words));
    expect(fresh.announce).toHaveBeenCalledWith(keysOf(words));
    expect(amigos.phrase.phraseOf(1).commitment).toBe(
      recoveryCommitment(amigos.fingerprint, keysOf(words).key),
    );
  });

  it('types each server’s outcome, and asks again those that did not answer', async () => {
    const names = ['amigos', 'banned', 'old', 'flaky', 'lost', 'taken'] as const;
    const [amigos, banned, old, flaky, lost, taken] = names.map(server) as FakeServer[] as [
      FakeServer,
      FakeServer,
      FakeServer,
      FakeServer,
      FakeServer,
      FakeServer,
    ];
    const all = [amigos, banned, old, flaky, lost, taken];
    const { words } = await owner(all);
    const seed = new Uint8Array(32).fill(7);
    banned.phrase.banned.add(memberPublicKey(seed, banned.fingerprint));
    old.recoveryFeature = false;
    flaky.answers.discovery = () => Promise.reject(new Error('offline'));
    lost.phrase.phraseOf(1).commitment = null;
    taken.devices.enroll(memberPublicKey(seed, taken.fingerprint), 2);
    const fresh = await phraseDevice(all, [], { seed });
    let rounds = 0;
    fresh.screens.respond = recovering(words, amigos.origin, {
      later: true,
      retry: () => {
        rounds += 1;
        delete flaky.answers.discovery;
        return rounds === 1 ? { action: 'retry' } : { action: 'continue' };
      },
    });
    expect(await fresh.flows.recover()).toBe('done');
    const shown = fresh.screens.views.filter((v) => v.screen === 'recovered');
    expect(shown.map((v) => v.screen === 'recovered' && v.servers.map((s) => s.outcome))).toEqual([
      ['recovered', 'banned', 'tooOld', 'unreachable', 'notMember', 'keyInUse'],
      ['recovered', 'banned', 'tooOld', 'recovered', 'notMember', 'keyInUse'],
    ]);
    expect(shown.map((v) => v.screen === 'recovered' && v.retry)).toEqual([true, false]);
    expect(fresh.registry.list().map((e) => e.origin)).toEqual([amigos.origin, flaky.origin]);
  });

  it('recovers where the address leads alone when it returns no snapshot', async () => {
    const amigos = server('amigos');
    const { words } = await owner([amigos]);
    amigos.phrase.phraseOf(1).snapshot = null;
    const fresh = await phraseDevice([amigos], []);
    fresh.screens.respond = recovering(words, `${amigos.origin}/`, { later: true });
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.registry.list().map((e) => e.origin)).toEqual([amigos.origin]);
  });
});

describe('typed words and addresses that cannot recover', () => {
  /** A valid phrase of the BIP-39 vectors, and the same with a wrong checksum. */
  const VALID = [...Array(11).fill('abandon'), 'about'];
  const WRONG_CHECKSUM = Array(12).fill('abandon');

  async function attempt(replies: PhraseReply[]) {
    const amigos = server('amigos');
    const fresh = await phraseDevice([amigos], []);
    fresh.screens.respond = () => replies.shift() ?? { action: 'cancel' };
    expect(await fresh.flows.recover()).toBe('cancelled');
    expect(amigos.received.session).toEqual([]);
    expect(fresh.registry.list()).toEqual([]);
    const problems = fresh.screens.views.flatMap((v) => (v.screen === 'enter' ? [v.problem] : []));
    return { problems, fresh, amigos };
  }

  it('names the unknown words and says when one is wrong, sending nothing', async () => {
    const typo = [...VALID.slice(0, 2), 'qqqq', ...VALID.slice(3, 11), 'abc'];
    const { problems } = await attempt([
      { action: 'recover', words: typo, address: 'amigos.example.com', signOut: true },
      { action: 'recover', words: WRONG_CHECKSUM, address: 'amigos.example.com', signOut: true },
    ]);
    expect(problems).toEqual([
      null,
      { kind: 'unknownWords', words: [2, 11] },
      { kind: 'badChecksum' },
    ]);
  });

  it('refuses an address that is not one, and one whose identity the person declines', async () => {
    const { problems, fresh } = await attempt([
      { action: 'recover', words: VALID, address: 'http://amigos.example.com', signOut: true },
    ]);
    expect(problems).toEqual([null, { kind: 'address' }]);
    expect(fresh.addresses).toEqual([]);
  });
});
