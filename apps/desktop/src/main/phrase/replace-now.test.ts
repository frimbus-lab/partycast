// Replacing the phrase with the current one where it does not finish: the new words are
// abandoned, the person declines the native question, or there is no server to replace
// it on, in which case the device keeps the new keys for servers joined later.

import { decodePhrase, recoveryPublicKeys } from '@partycast/identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { type PhraseDevice, phraseDevice, writer } from '../test-support/phrase';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A device that made a phrase on `servers`; resolves the words. */
async function made(servers: readonly FakeServer[]) {
  const device = await phraseDevice(servers, servers);
  device.screens.respond = writer();
  await device.flows.create();
  return { device, old: [...device.screens.words] };
}

/** Replaces with `old` typed as the current phrase; `abandon` closes the new words. */
function replacing(device: PhraseDevice, old: readonly string[], abandon = false) {
  device.screens.respond = writer({
    intro: () => ({ action: 'current' }),
    enter: () => ({ action: 'words', words: old }),
    ...(abandon ? { words: () => ({ action: 'cancel' }) } : {}),
  });
}

describe('replacing with the current phrase', () => {
  it('changes nothing when the new words are abandoned', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const { device, old } = await made([amigos]);
    const before = amigos.phrase.phraseOf(1).commitment;
    const trusted = device.trust.trusted;
    replacing(device, old, true);
    expect(await device.flows.create()).toBe('cancelled');
    expect(amigos.phrase.phraseOf(1).commitment).toBe(before);
    expect(device.trust.trusted).toEqual(trusted);
  });

  it('registers nothing when the person declines, and says so', async () => {
    const amigos = new FakeServer('https://amigos.example.com');
    const { device, old } = await made([amigos]);
    const before = amigos.phrase.phraseOf(1).commitment;
    device.confirm.answer = false;
    replacing(device, old);
    expect(await device.flows.create()).toBe('cancelled');
    expect(device.screens.screens.at(-1)).toBe('abandoned');
    expect(amigos.phrase.phraseOf(1).commitment).toBe(before);
  });

  it('keeps the new keys for later when the device has joined no server', async () => {
    const { device, old } = await made([]);
    replacing(device, old);
    expect(await device.flows.create()).toBe('done');
    expect(device.screens.views.at(-1)).toEqual({ screen: 'done', servers: [], replaced: true });
    const shown = recoveryPublicKeys(decodePhrase(device.screens.words.join(' ')));
    expect(device.trust.trusted).toEqual(shown);
    expect(device.asked).toEqual([]);
  });
});
