// Recovering where it cannot go all the way: no server takes the phrase, a server that
// will not give a challenge, an address whose identity the person declines or that
// conflicts with a pin, and a new phrase the person starts and then abandons.

import { decodePhrase, recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhraseReply } from '../../shared/phrase-window';
import { failure } from '../servers/result';
import { FakeServer } from '../test-support/fake-server';
import { type PhraseDevice, phraseDevice, writer } from '../test-support/phrase';
import { settle } from '../test-support/siblings';
import { recoverOutcome } from './recover';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A valid phrase of the BIP-39 vectors. */
const VALID = [...Array(11).fill('abandon'), 'about'];
const server = (name: string) => new FakeServer(`https://${name}.example.com`);
const keysOf = (words: readonly string[]) => recoveryPublicKeys(decodePhrase(words.join(' ')));

/** A person whose only device made a phrase on `at`; resolves the words. */
async function owner(at: FakeServer) {
  const device = await phraseDevice([at], [at]);
  device.screens.respond = writer();
  await device.flows.create();
  await settle();
  return [...device.screens.words];
}

const recovering = (words: readonly string[], address: string): PhraseReply => ({
  action: 'recover',
  ...{ words, address, signOut: true },
});

/** The problems each `enter` screen showed. */
const problems = (device: PhraseDevice) =>
  device.screens.views.flatMap((v) => (v.screen === 'enter' ? [v.problem] : []));

describe('recovering where no server takes the phrase', () => {
  it('shows each outcome and ends, offering no new phrase', async () => {
    const amigos = server('amigos');
    const fresh = await phraseDevice([amigos], []);
    fresh.screens.respond = writer({ enter: () => recovering(VALID, amigos.origin) });
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.screens.views.find((v) => v.screen === 'recovered')).toEqual({
      screen: 'recovered',
      servers: [{ name: 'amigos.example.com', outcome: 'notMember' }],
      retry: false,
    });
    expect(fresh.screens.screens).not.toContain('offerNew');
    expect(fresh.registry.list()).toEqual([]);
  });

  it('offers to try again a server that gives no challenge', async () => {
    const amigos = server('amigos');
    const words = await owner(amigos);
    amigos.answers.challenge = () => Promise.resolve({ status: 503, body: undefined });
    const fresh = await phraseDevice([amigos], []);
    const sent = amigos.received.session.length;
    fresh.screens.respond = writer({ enter: () => recovering(words, amigos.origin) });
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.screens.views.find((v) => v.screen === 'recovered')).toMatchObject({
      servers: [{ outcome: 'unreachable' }],
      retry: true,
    });
    expect(amigos.received.session).toHaveLength(sent);
  });
});

describe('an address that cannot be trusted', () => {
  it('is declined when the person does not recognise the server', async () => {
    const amigos = server('amigos');
    const fresh = await phraseDevice([amigos], []);
    fresh.confirmations.answer = false;
    const replies = [recovering(VALID, 'amigos.example.com')];
    fresh.screens.respond = () => replies.shift() ?? { action: 'cancel' };
    expect(await fresh.flows.recover()).toBe('cancelled');
    expect(problems(fresh)).toEqual([null, { kind: 'server', reason: 'declined' }]);
    expect(amigos.received.session).toEqual([]);
  });

  it('conflicts with the pin when another server answers at a pinned origin', async () => {
    const amigos = server('amigos');
    const impostor = new FakeServer(amigos.origin);
    const fresh = await phraseDevice([impostor], [amigos]);
    const replies = [recovering(VALID, 'amigos.example.com')];
    fresh.screens.respond = () => replies.shift() ?? { action: 'cancel' };
    expect(await fresh.flows.recover()).toBe('cancelled');
    expect(problems(fresh)).toEqual([null, { kind: 'server', reason: 'pinConflict' }]);
    expect(impostor.received.session).toEqual([]);
  });
});

describe('a new phrase abandoned after recovering', () => {
  it('keeps the used phrase, trusted here, as declining one would', async () => {
    const amigos = server('amigos');
    const words = await owner(amigos);
    const fresh = await phraseDevice([amigos], []);
    fresh.screens.respond = writer({
      enter: () => recovering(words, amigos.origin),
      words: () => ({ action: 'cancel' }),
    });
    expect(await fresh.flows.recover()).toBe('done');
    expect(fresh.screens.screens).toContain('words');
    expect(fresh.trust.trusted).toEqual(keysOf(words));
    expect(fresh.announce).toHaveBeenCalledWith(keysOf(words));
  });
});

describe('recoverOutcome', () => {
  it('reads a failure it does not name as failed, and one that may pass as unreachable', () => {
    expect(recoverOutcome(failure('invalid_request'))).toBe('failed');
    expect(recoverOutcome(failure('server_down'))).toBe('unreachable');
  });
});
