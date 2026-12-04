import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { RestClient, RestResult } from '../connection/rest';
import {
  createRecoveryLink,
  DAY,
  listMemberDevices,
  listRecoveryLinks,
  recoveryLink,
  revokeRecoveryLink,
} from './recovery-api';

const server = { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' };
const CODE = 'ucq2fi5euwtkpkfjvkv2zlnov4';

describe('recoveryLink', () => {
  it('rebuilds a link to this server with its pinned fingerprint, the code in lowercase', () => {
    expect(recoveryLink(server, `${server.origin}/r/${CODE}#pc1-x`)).toBe(
      `${server.origin}/r/${CODE}#pc1-x`,
    );
    expect(recoveryLink(server, `${server.origin}/r/${CODE.toUpperCase()}#pc1-x`)).toBe(
      `${server.origin}/r/${CODE}#pc1-x`,
    );
  });

  it('refuses another server, another fingerprint or a malformed code', () => {
    for (const link of [
      `https://evil.example.com/r/${CODE}#pc1-x`,
      `${server.origin}/r/${CODE}#pc1-y`,
      `${server.origin}/i/${CODE}#pc1-x`,
      `${server.origin}/r/${CODE.slice(0, 25)}b#pc1-x`,
      `${server.origin}/r/${CODE}x#pc1-x`,
      `${server.origin}/r/../${CODE}#pc1-x`,
    ]) {
      expect(recoveryLink(server, link)).toBeUndefined();
    }
  });
});

const ok = <T>(value: T): RestResult<T> => ({ ok: true, value });
/** How and when a device was added, which every listed device says. */
const ADDED = { enrolledVia: 'join', addedAt: 1_699_000_000 };
const refused: RestResult<never> = { ok: false, reason: 'forbidden' };

/** A REST client that answers every request with `result`, and records the requests. */
function fakeRest(result: RestResult<unknown>) {
  const calls: unknown[][] = [];
  const request = (...call: unknown[]) => {
    calls.push(call);
    return Promise.resolve(result);
  };
  const rest = { request, get: (path: string) => request('GET', path) } as unknown as RestClient;
  return { rest, calls };
}

describe('a member\u2019s devices and the recovery links (chat.md \u00a711, \u00a712)', () => {
  it('lists devices without the nulls a newer server sends for absent fields', async () => {
    const added = ADDED;
    const devices = [
      { id: 4, label: null, lastSeenAt: 1_700_000_000, ...added },
      { id: 5, label: 'Phone', ...added, enrolledVia: 'hologram' },
    ];
    const { rest, calls } = fakeRest(ok(devices));
    expect(await listMemberDevices(rest, 3)).toEqual(
      ok([
        { id: 4, lastSeenAt: 1_700_000_000, ...added },
        // A way of enrolling a newer server adds reads as unknown.
        { id: 5, label: 'Phone', ...added, enrolledVia: 'unknown' },
      ]),
    );
    expect(calls).toEqual([['GET', '/members/3/devices']]);
  });

  it.each([
    ['not a list', { id: 4 }],
    ['a device without an id', [{ label: 'Phone', ...ADDED }]],
    ['a label that is no text', [{ id: 4, label: 7, ...ADDED }]],
    ['a time that is no number', [{ id: 4, lastSeenAt: 'today', ...ADDED }]],
    ['a device without how it was added', [{ id: 4, addedAt: 1_699_000_000 }]],
    ['a device without when it was added', [{ id: 4, enrolledVia: 'join' }]],
  ])('reads %s as an unexpected answer', async (_case, answer) => {
    expect(await listMemberDevices(fakeRest(ok(answer)).rest, 3)).toEqual({
      ok: false,
      reason: 'unexpected',
    });
  });

  it('lists the links, and refuses one that lacks a field', async () => {
    const times = { createdAt: 1_700_000_000, expiresAt: 1_700_086_400 };
    const link = build('RecoveryLinkInfo', {
      id: 5,
      memberId: 3,
      createdBy: 1,
      signOutDevices: true,
      ...times,
    });
    expect(await listRecoveryLinks(fakeRest(ok([link])).rest)).toEqual(ok([link]));
    const { signOutDevices: _missing, ...partial } = link;
    expect(await listRecoveryLinks(fakeRest(ok([partial])).rest)).toMatchObject({ ok: false });
    expect(await listRecoveryLinks(fakeRest(refused).rest)).toEqual(refused);
    expect(await listMemberDevices(fakeRest(refused).rest, 3)).toEqual(refused);
  });

  it('revokes a link by its id', async () => {
    const { rest, calls } = fakeRest(ok(null));
    expect(await revokeRecoveryLink(rest, 5)).toEqual(ok(null));
    expect(calls).toEqual([['DELETE', '/recovery-links/5']]);
  });

  it('creates a link, showing it only when it names this server', async () => {
    const request = { expiresIn: DAY, signOutDevices: true } as const;
    const target = { server, member: 3 };
    const link = `${server.origin}/r/${CODE}#pc1-x`;
    const { rest, calls } = fakeRest(ok({ id: 9, link, expiresAt: 1_700_086_400 }));
    expect(await createRecoveryLink(rest, target, request)).toEqual(
      ok({ link, expiresAt: 1_700_086_400, signOutDevices: true }),
    );
    expect(calls).toEqual([['POST', '/members/3/recovery-links', request]]);
    for (const answer of [null, {}, { link: 7, expiresAt: 'soon' }]) {
      expect(await createRecoveryLink(fakeRest(ok(answer)).rest, target, request)).toEqual(
        ok({ link: undefined, expiresAt: 0, signOutDevices: true }),
      );
    }
    expect(await createRecoveryLink(fakeRest(refused).rest, target, request)).toEqual(refused);
  });
});
