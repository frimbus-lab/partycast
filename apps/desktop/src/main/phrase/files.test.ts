// The phrase's private files hold public keys only, and a damaged one is refused whole.

import { recoveryPublicKeys, siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import { phraseQueueFile } from './queue-file';
import { trustFile } from './trust-file';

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
    for (const contents of [
      { pending },
      { pending: { ...pending, keys: null } },
      { pending: null },
    ]) {
      const text = trustFile.serialize(contents);
      expect(trustFile.parse(text)).toEqual(contents);
      expect(trustFile.serialize(trustFile.parse(text))).toBe(text);
    }
  });

  it('refuses anything else', () => {
    for (const text of [
      '{"version":1}',
      JSON.stringify({ version: 1, pending: 'soon' }),
      JSON.stringify({ version: 1, pending: { keys, from: 'x', sentAt: 1, arrivedAt: 2 } }),
      JSON.stringify({ version: 1, pending: { keys, from, sentAt: -1, arrivedAt: 2 } }),
      JSON.stringify({
        version: 1,
        pending: { keys: { key: 'x' }, from, sentAt: 1, arrivedAt: 2 },
      }),
    ]) {
      expect(() => trustFile.parse(text), text).toThrow('Unrecognized recovery trust file');
    }
  });
});

describe('recovery-queue.json', () => {
  const parse = (tasks: unknown, snapshot: unknown = null) =>
    phraseQueueFile.parse(JSON.stringify({ version: 1, tasks, snapshot }));

  it('keeps commitments of keys, removals and snapshots, and the last digest', () => {
    const contents = {
      tasks: [
        { kind: 'commit' as const, ...task, keys },
        { kind: 'commit' as const, ...task, keys: null },
        { kind: 'snapshot' as const, ...task },
      ],
      snapshot: 'a'.repeat(64),
    };
    const text = phraseQueueFile.serialize(contents);
    expect(phraseQueueFile.parse(text)).toEqual(contents);
    expect(phraseQueueFile.serialize(phraseQueueFile.parse(text))).toBe(text);
    expect(parse([{ kind: 'snapshot', ...task, extra: 1 }]).tasks).toEqual([contents.tasks[2]]);
  });

  it('refuses a task it cannot read', () => {
    for (const tasks of [
      [{ kind: 'snapshot', ...task, keys }],
      [{ kind: 'snapshot', ...task, keys: null }],
      [{ kind: 'commit', ...task }],
      [{ kind: 'other', ...task }],
      [task.origin],
      [{ kind: 'commit', ...task, keys, origin: 'nope' }],
      [{ kind: 'commit', ...task, keys, attempts: 1.5 }],
    ]) {
      expect(() => parse(tasks), JSON.stringify(tasks)).toThrow('Unrecognized recovery queue file');
    }
    expect(() => parse([], 'short')).toThrow('snapshot');
    expect(() => parse({})).toThrow('tasks');
  });
});
