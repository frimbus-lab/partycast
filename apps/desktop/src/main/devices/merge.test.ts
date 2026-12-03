import { fc } from '@fast-check/vitest';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';
import type { ServerEntry } from '../servers/registry';
import { sibling as siblingArbitrary, siblingKeys } from '../test-support/devices';
import { serverEntry } from '../test-support/servers';
import type { SiblingDevice } from './directory-file';
import { type Listing, type MergeInput, mergeDevices, RefTable } from './merge';
import type { PendingRevocation } from './queue-file';

const [keys] = fc.sample(siblingKeys, { numRuns: 1, seed: 1 });
const self = {
  ...(keys as NonNullable<typeof keys>),
  label: 'Desk',
  linkedBy: null,
  linkedAt: 100,
};
const entries = fc.sample(serverEntry, { numRuns: 4, seed: 2 }).map((entry, index): ServerEntry => {
  const { keyId: _, signedOut: __, ...plain } = entry;
  return { ...plain, origin: `https://s${index}.example`, name: `S${index}` };
}) as [ServerEntry, ServerEntry, ServerEntry, ServerEntry];

const listed = (...devices: ReturnType<typeof build<'Device'>>[]): Listing => ({
  kind: 'listed',
  devices,
});

function merge(overrides: Partial<MergeInput>) {
  return mergeDevices({
    self,
    siblings: [],
    servers: [],
    pending: [],
    refs: new RefTable(),
    ...overrides,
  });
}

function revocation(entry: ServerEntry, keyId: number, isSelf: boolean): PendingRevocation {
  const { origin, fingerprint, name } = entry;
  return {
    origin,
    fingerprint,
    name,
    keyId,
    label: null,
    deviceId: null,
    self: isSelf,
    attempts: 1,
    nextAt: 0,
  };
}

describe('mergeDevices', () => {
  it('lists this device on each server, and other devices once per server', () => {
    const [first, second] = entries;
    const mine = build('Device', { id: 1, current: true, lastSeenAt: 500 });
    const other = build('Device', {
      id: 2,
      current: false,
      label: 'Phone',
      addedAt: 300,
      addedBy: 1,
      lastSeenAt: 400,
    });
    const refs = new RefTable();
    const [me, phone] = merge({
      refs,
      servers: [
        { entry: first, listing: listed(mine, other) },
        {
          entry: second,
          listing: listed(build('Device', { id: 9, current: true, lastSeenAt: 200 })),
        },
      ],
    });
    expect(me).toMatchObject({
      current: true,
      known: true,
      label: 'Desk',
      linkedAt: 100,
      linkedBy: null,
      lastActiveAt: 500,
    });
    expect(me?.servers).toEqual([
      { origin: first.origin, name: first.name, standing: 'enrolled', lastSeenAt: 500 },
      { origin: second.origin, name: second.name, standing: 'enrolled', lastSeenAt: 200 },
    ]);
    expect(phone).toEqual({
      ref: refs.ref({ kind: 'server', origin: first.origin, keyId: 2 }),
      current: false,
      known: false,
      label: 'Phone',
      linkedAt: 300,
      linkedBy: me?.ref,
      lastActiveAt: 400,
      servers: [{ origin: first.origin, name: first.name, standing: 'enrolled', lastSeenAt: 400 }],
    });
  });

  it('says where this device is revoked, pending, unreachable or on an old server', () => {
    const [signedOut, pendingOn, down, old] = entries;
    const [me] = merge({
      servers: [
        { entry: { ...signedOut, signedOut: true }, listing: { kind: 'revoked' } },
        {
          entry: { ...pendingOn, keyId: 4 },
          listing: listed(build('Device', { id: 4, current: true })),
        },
        { entry: down, listing: { kind: 'unreachable' } },
        { entry: old, listing: { kind: 'unsupported' } },
      ],
      pending: [
        revocation(pendingOn, 4, true),
        revocation({ ...down, origin: 'https://gone.example', name: 'Gone' }, 3, true),
      ],
    });
    expect(me?.servers.map((s) => [s.name, s.standing])).toEqual([
      [signedOut.name, 'revoked'],
      [pendingOn.name, 'pending'],
      [down.name, 'unreachable'],
      [old.name, 'unsupported'],
      ['Gone', 'pending'],
    ]);
    expect(me?.lastActiveAt).toBeNull();
  });

  it('matches siblings by their key ids, and marks a server not told of them', () => {
    const [first, second, third] = entries;
    const [base] = fc.sample(siblingArbitrary, { numRuns: 1, seed: 3 }) as [SiblingDevice];
    const laptop: SiblingDevice = {
      ...base,
      label: 'Laptop',
      linkedBy: self.deviceId,
      linkedAt: 50,
      keyIds: { [first.origin]: 7, [second.origin]: 8 },
    };
    const [, sibling] = merge({
      siblings: [laptop],
      servers: [
        {
          entry: first,
          listing: listed(
            build('Device', { id: 1, current: true }),
            build('Device', { id: 7, current: false, lastSeenAt: 9 }),
          ),
        },
        { entry: second, listing: listed(build('Device', { id: 2, current: true })) },
        { entry: third, listing: listed(build('Device', { id: 3, current: true })) },
      ],
    });
    expect(sibling).toMatchObject({
      known: true,
      label: 'Laptop',
      linkedAt: 50,
      linkedBy: null,
      lastActiveAt: 9,
    });
    expect(sibling?.servers.map((s) => s.standing)).toEqual(['enrolled', 'revoked', 'notTold']);
  });

  it('names a sibling as the device that linked another', () => {
    const [first] = entries;
    const [one, two] = fc.sample(siblingArbitrary, { numRuns: 2, seed: 4 }) as [
      SiblingDevice,
      SiblingDevice,
    ];
    const older = { ...one, linkedAt: 1, keyIds: { [first.origin]: 5 } };
    const newer = { ...two, linkedAt: 2, linkedBy: one.deviceId, keyIds: {} };
    const refs = new RefTable();
    const devices = merge({
      refs,
      siblings: [newer, older],
      servers: [
        { entry: first, listing: listed(build('Device', { id: 6, current: false, addedBy: 5 })) },
      ],
    });
    const olderRef = refs.ref({ kind: 'sibling', deviceId: one.deviceId });
    const newerRef = refs.ref({ kind: 'sibling', deviceId: two.deviceId });
    const [, ...others] = devices;
    expect(others.map((d) => d.linkedAt)).toEqual(
      [...others.map((d) => d.linkedAt)].sort((a, b) => (a ?? 0) - (b ?? 0)),
    );
    expect(others.find((d) => d.ref === newerRef)?.linkedBy).toBe(olderRef);
    expect(others.find((d) => !d.known)?.linkedBy).toBe(olderRef);
  });
});

describe('RefTable', () => {
  it('gives each target one opaque ref, and resolves only refs it gave', () => {
    const refs = new RefTable();
    // Not hexadecimal, so no random UUID can contain it by chance.
    const deviceId = 'device-xyz';
    const ref = refs.ref({ kind: 'sibling', deviceId });
    expect(refs.ref({ kind: 'sibling', deviceId })).toBe(ref);
    expect(ref).not.toContain(deviceId);
    expect(refs.resolve(ref)).toEqual({ kind: 'sibling', deviceId });
    expect(refs.resolve('nope')).toBeUndefined();
    expect(refs.resolve(7)).toBeUndefined();
  });
});
