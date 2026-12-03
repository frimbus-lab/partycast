import { describe, expect, it, vi } from 'vitest';

import { ManualTimers } from '../test-support/linking';
import { PairingEnded, RELAY_LIMITS, RelayClient, relayUrl } from './relay';
import type { RelaySocketEvents } from './relay-socket';

/** A client on a scripted socket: `events` plays the relay, `sent` is what it received. */
function client({ lifetimeMs = 60_000 } = {}) {
  const sent: string[] = [];
  const close = vi.fn();
  let events!: RelaySocketEvents;
  const timers = new ManualTimers();
  const abort = new AbortController();
  const relay = new RelayClient({
    connect: (_url, socketEvents) => {
      events = socketEvents;
      return { send: (text) => sent.push(text), close };
    },
    url: 'wss://relay.example/api/v1/pairing/K7QM4XRT',
    hello: { type: 'guest' },
    timers,
    lifetimeMs,
    signal: abort.signal,
  });
  const frame = (value: unknown) => events.text(JSON.stringify(value));
  const data = (bytes: Uint8Array) =>
    frame({ type: 'data', data: Buffer.from(bytes).toString('base64url') });
  return { relay, events, sent, close, timers, abort, frame, data };
}

const ended = (reason: string) => new PairingEnded(reason as PairingEnded['reason']);

describe('RelayClient', () => {
  it('says which side it is once the socket opens, and sends data after it', () => {
    const { relay, events, sent } = client();
    relay.send(new Uint8Array([1, 2]));
    expect(sent).toEqual([]);
    events.open();
    expect(sent.map((text) => JSON.parse(text))).toEqual([
      { type: 'guest' },
      { type: 'data', data: 'AQI' },
    ]);
  });

  it('hands over peer and data in order, then the end', async () => {
    const { relay, events, frame, data } = client();
    events.open();
    frame({ type: 'peer' });
    data(new Uint8Array([9]));
    frame({ type: 'end', reason: 'peerLeft' });
    expect(await relay.next()).toEqual({ kind: 'peer' });
    expect(await relay.next()).toEqual({ kind: 'data', bytes: new Uint8Array([9]) });
    await expect(relay.next()).rejects.toEqual(ended('peerLeft'));
    expect(await relay.ended).toBe('peerLeft');
  });

  it('wakes a reader that waits', async () => {
    const { relay, events, data } = client();
    events.open();
    const next = relay.next();
    data(new Uint8Array([3]));
    expect(await next).toEqual({ kind: 'data', bytes: new Uint8Array([3]) });
  });

  it.each([
    ['expired', 'expired'],
    ['tooLarge', 'tooLarge'],
    ['somethingNew', 'refused'],
    ['constructor', 'refused'],
  ])('reads the relay’s end %s as %s', async (reason, end) => {
    const { relay, events, frame } = client();
    events.open();
    frame({ type: 'end', reason });
    await expect(relay.next()).rejects.toEqual(ended(end));
  });

  it.each([
    ['a socket that never opened', false, 1006, 'refused'],
    ['the slot’s member check', true, 4001, 'refused'],
    ['a broken rule', true, 4003, 'refused'],
    ['a taken side', true, 4004, 'refused'],
    ['a dropped connection', true, 1006, 'unreachable'],
  ])('ends after %s', async (_case, opened, code, end) => {
    const { relay, events } = client();
    if (opened) {
      events.open();
    }
    events.closed(code);
    await expect(relay.next()).rejects.toEqual(ended(end));
  });

  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['data that is not text', JSON.stringify({ type: 'data', data: 7 })],
    ['data that is not base64url', JSON.stringify({ type: 'data', data: 'a+b/' })],
    ['data with stray bits', JSON.stringify({ type: 'data', data: 'AR' })],
    ['a side claimed by the relay', JSON.stringify({ type: 'host', token: 't' })],
    ['an end without a reason', JSON.stringify({ type: 'end' })],
  ])('ends as malformed on %s', async (_case, text) => {
    const { relay, events } = client();
    events.open();
    events.text(text);
    await expect(relay.next()).rejects.toEqual(ended('malformed'));
  });

  it('ends as malformed on a binary message', async () => {
    const { relay, events } = client();
    events.open();
    events.binary();
    await expect(relay.next()).rejects.toEqual(ended('malformed'));
  });

  it('ignores frames of a type it does not know', async () => {
    const { relay, events, frame, data } = client();
    events.open();
    frame({ type: 'ping' });
    data(new Uint8Array([1]));
    expect(await relay.next()).toMatchObject({ kind: 'data' });
  });

  it('refuses a frame larger than the relay forwards', async () => {
    const { relay, events, data } = client();
    events.open();
    data(new Uint8Array(RELAY_LIMITS.frameBytes + 1));
    await expect(relay.next()).rejects.toEqual(ended('tooLarge'));
  });

  it('refuses a message too long to hold one frame', async () => {
    const { relay, events } = client();
    events.open();
    events.text(' '.repeat(RELAY_LIMITS.frameBytes * 2));
    await expect(relay.next()).rejects.toEqual(ended('tooLarge'));
  });

  it('refuses more frames than one direction may carry', async () => {
    const { relay, events, data } = client();
    events.open();
    for (let index = 0; index <= RELAY_LIMITS.framesPerDirection; index += 1) {
      data(new Uint8Array([index]));
    }
    expect(await relay.ended).toBe('tooLarge');
  });

  it('refuses to send past the limits, and ends', async () => {
    const { relay, events } = client();
    events.open();
    const frame = new Uint8Array(RELAY_LIMITS.frameBytes);
    expect(() => {
      for (let index = 0; index < 9; index += 1) {
        relay.send(frame);
      }
    }).toThrow(ended('tooLarge'));
    expect(await relay.ended).toBe('tooLarge');
    expect(() => relay.send(new Uint8Array(1))).toThrow(ended('tooLarge'));
  });

  it('ends as cancelled when aborted, and closes the socket', async () => {
    const { relay, abort, close } = client();
    abort.abort();
    await expect(relay.next()).rejects.toEqual(ended('cancelled'));
    expect(close).toHaveBeenCalled();
  });

  it('gives up as expired after its lifetime, and not before', async () => {
    const { relay, timers } = client({ lifetimeMs: 1000 });
    timers.advance(999);
    const next = relay.next();
    timers.advance(1);
    await expect(next).rejects.toEqual(ended('expired'));
    expect(timers.pending).toBe(0);
  });

  it('keeps the first ending', async () => {
    const { relay, events, frame } = client();
    events.open();
    frame({ type: 'end', reason: 'expired' });
    events.closed(1000);
    relay.close();
    expect(await relay.ended).toBe('expired');
  });

  it('closes a socket that connected after an abort', () => {
    const close = vi.fn();
    const abort = new AbortController();
    abort.abort();
    new RelayClient({
      connect: () => ({ send: () => undefined, close }),
      url: 'wss://relay.example/api/v1/pairing/K7QM4XRT',
      hello: { type: 'guest' },
      timers: new ManualTimers(),
      lifetimeMs: 1,
      signal: abort.signal,
    });
    expect(close).toHaveBeenCalled();
  });
});

describe('relayUrl', () => {
  it('uses wss for https and ws for http', () => {
    expect(relayUrl('https://a.example', 'K7QM4XRT')).toBe(
      'wss://a.example/api/v1/pairing/K7QM4XRT',
    );
    expect(relayUrl('http://127.0.0.1:8080', 'K7QM4XRT')).toBe(
      'ws://127.0.0.1:8080/api/v1/pairing/K7QM4XRT',
    );
  });
});
