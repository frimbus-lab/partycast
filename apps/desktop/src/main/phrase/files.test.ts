// The phrase's private files hold public keys only, and a damaged one is refused whole.

import { recoveryPublicKeys, siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import { parsePhraseQueue, serializePhraseQueue } from './queue-file';
import { parseTrust, serializeTrust, UnrecognizedTrustError } from './trust-file';

const keys = recoveryPublicKeys(new Uint8Array(16).fill(4));
const from = siblingPublicKeys(new Uint8Array(32).fill(4)).deviceId;
const task = {
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
  name: 'Os Amigos',
  attempts: 1,
  nextAt: 5,
};

describe('recovery-trust.json', () => {
  it('keeps a pending change, or none, exactly', () => {
    const pending = { keys, from, sentAt: 1, arrivedAt: 2 };
    expect(parseTrust(serializeTrust(pending))).toEqual(pending);
    expect(parseTrust(serializeTrust({ ...pending, keys: null }))?.keys).toBeNull();
    expect(parseTrust(serializeTrust(null))).toBeNull();
  });

  it('refuses anything else', () => {
    for (const text of [
      '{',
      '{"version":2,"pending":null}',
      '[]',
      'null',
      JSON.stringify({ version: 1, pending: 'soon' }),
      JSON.stringify({ version: 1, pending: { keys, from: 'x', sentAt: 1, arrivedAt: 2 } }),
      JSON.stringify({ version: 1, pending: { keys, from, sentAt: -1, arrivedAt: 2 } }),
    ]) {
      expect(() => parseTrust(text), text).toThrow(UnrecognizedTrustError);
    }
  });
});

describe('recovery-queue.json', () => {
  it('keeps commitments of keys, removals and snapshots, and the last digest', () => {
    const contents = {
      tasks: [
        { kind: 'commit' as const, ...task, keys },
        { kind: 'commit' as const, ...task, keys: null },
        { kind: 'snapshot' as const, ...task },
      ],
      snapshot: 'a'.repeat(64),
    };
    expect(parsePhraseQueue(serializePhraseQueue(contents))).toEqual(contents);
  });

  it('refuses a task it cannot read', () => {
    for (const tasks of [
      [{ kind: 'snapshot', ...task, keys }],
      [{ kind: 'other', ...task }],
      [task.origin],
      [{ kind: 'commit', ...task, keys, origin: 'nope' }],
      [{ kind: 'commit', ...task, keys, attempts: 1.5 }],
    ]) {
      expect(() =>
        parsePhraseQueue(JSON.stringify({ version: 1, tasks, snapshot: null })),
      ).toThrow();
    }
    expect(() =>
      parsePhraseQueue(JSON.stringify({ version: 1, tasks: [], snapshot: 'short' })),
    ).toThrow();
    expect(() => parsePhraseQueue('not json')).toThrow();
    expect(() => parsePhraseQueue('[]')).toThrow();
  });
});
