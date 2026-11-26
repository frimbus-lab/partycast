import { test } from '@fast-check/vitest';
import { arbitrary, build, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { RestClient, RestResult } from '../connection/rest';
import {
  changeRole,
  createChannel,
  createInvitation,
  deleteChannel,
  fetchAuditLog,
  invitationLink,
  isAuditEntry,
  isInvitation,
  listInvitations,
  revokeInvitation,
  updateChannel,
} from './api';

const SERVER = {
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
};

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** A REST client that records each call and answers with `result`. */
function fakeRest(result: RestResult<unknown>) {
  const calls: Call[] = [];
  const request = (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body });
    return Promise.resolve(result);
  };
  const rest = { request, get: (path: string) => request('GET', path) } as unknown as RestClient;
  return { rest, calls };
}

const ok = (value: unknown): RestResult<unknown> => ({ ok: true, value });

/** An invitation the client accepts: positive ids, and times a date can hold. */
const usable = () =>
  build('Invitation', { id: 7, createdAt: 1_768_478_400, createdBy: 1, expiresAt: undefined });

describe('channel endpoints', () => {
  it('creates a text channel, renames or moves one, and deletes one', async () => {
    const channel = build('Channel', { id: 4 });
    const { rest, calls } = fakeRest(ok(channel));
    expect(await createChannel(rest, 'clips')).toEqual({ ok: true, value: channel });
    expect(await updateChannel(rest, 4, { name: 'replays' })).toEqual({ ok: true, value: channel });
    await deleteChannel(rest, 4);
    expect(calls).toEqual([
      { method: 'POST', path: '/channels', body: { name: 'clips', kind: 'text' } },
      { method: 'PATCH', path: '/channels/4', body: { name: 'replays' } },
      { method: 'DELETE', path: '/channels/4', body: undefined },
    ]);
  });

  it('calls a malformed channel unexpected, and passes failures on', async () => {
    expect(await createChannel(fakeRest(ok({ id: 'x' })).rest, 'a')).toEqual({
      ok: false,
      reason: 'unexpected',
    });
    const refused = fakeRest({ ok: false, reason: 'forbidden' });
    expect(await updateChannel(refused.rest, 1, { position: 2 })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
  });
});

describe('changeRole', () => {
  it('patches the member and checks the answer', async () => {
    const member = build('Member', { id: 3, role: 'moderator' });
    const { rest, calls } = fakeRest(ok(member));
    expect(await changeRole(rest, 3, 'moderator')).toEqual({ ok: true, value: member });
    expect(calls).toEqual([{ method: 'PATCH', path: '/members/3', body: { role: 'moderator' } }]);
    expect(await changeRole(fakeRest(ok(null)).rest, 3, 'member')).toMatchObject({ ok: false });
  });
});

describe('invitations', () => {
  /** The schema allows 0, but ids are positive (chat.md); times fit in a date. */
  const positive = arbitrary('Invitation').map((value) => ({
    ...value,
    id: Math.max(1, value.id),
    createdAt: value.createdAt % 1e12,
    ...(value.createdBy === undefined ? {} : { createdBy: Math.max(1, value.createdBy) }),
    ...(value.expiresAt === undefined ? {} : { expiresAt: value.expiresAt % 1e12 }),
  }));

  test.prop([positive])('accepts every invitation with positive ids', (value) => {
    expect(isInvitation(value)).toBe(true);
  });

  it.each([
    ['a missing id', { id: undefined }],
    ['uses that are not counts', { uses: -1 }],
    ['a role that is not text', { role: 3 }],
    ['an expiry that is not a time', { expiresAt: 'soon' }],
    ['a creator that is not an id', { createdBy: 0 }],
    ['a creation time no date can hold', { createdAt: 9e12 }],
  ])('refuses an invitation with %s', (_, change) => {
    expect(isInvitation(usable())).toBe(true);
    expect(isInvitation({ ...usable(), ...change })).toBe(false);
  });

  it('lists usable invitations without the nulls a newer server may send', async () => {
    const invitation = { ...wire.build('Invitation'), id: 2, expiresAt: null, maxUses: 5 };
    const { rest } = fakeRest(ok([invitation]));
    const result = await listInvitations(rest);
    expect(result.ok && result.value[0]).not.toHaveProperty('expiresAt');
    expect(await listInvitations(fakeRest(ok([{}])).rest)).toMatchObject({ reason: 'unexpected' });
  });

  it('creates one, building its link from the pinned origin and fingerprint', async () => {
    const invitation = usable();
    const link = `${SERVER.origin}/i/AbC123#${SERVER.fingerprint}`;
    const { rest, calls } = fakeRest(ok({ invitation, link }));
    const body = { role: 'member' as const, expiresIn: 604_800 };
    expect(await createInvitation(rest, SERVER, body)).toEqual({ ok: true, value: link });
    expect(calls).toEqual([{ method: 'POST', path: '/invitations', body }]);
  });

  it('succeeds without a link when the server’s cannot be verified', async () => {
    const invitation = usable();
    const elsewhere = fakeRest(ok({ invitation, link: 'https://elsewhere.example/i/a#pc1-x' }));
    expect(await createInvitation(elsewhere.rest, SERVER, { role: 'member' })).toEqual({
      ok: true,
      value: undefined,
    });
    const malformed = fakeRest(ok({ link: `${SERVER.origin}/i/a#${SERVER.fingerprint}` }));
    expect(await createInvitation(malformed.rest, SERVER, { role: 'member' })).toEqual({
      ok: true,
      value: undefined,
    });
    const refused = fakeRest({ ok: false, reason: 'forbidden' });
    expect(await createInvitation(refused.rest, SERVER, { role: 'admin' })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
  });

  it('revokes one', async () => {
    const { rest, calls } = fakeRest(ok(null));
    await revokeInvitation(rest, 7);
    expect(calls).toEqual([{ method: 'DELETE', path: '/invitations/7', body: undefined }]);
  });
});

describe('invitationLink (joining.md §1)', () => {
  it('is `<origin>/i/<code>#<fingerprint>` with the code the server chose', () => {
    const link = `${SERVER.origin}/i/mfrggzdfmztwq2lk#${SERVER.fingerprint}`;
    expect(invitationLink(SERVER, link)).toBe(link);
  });

  it.each([
    ['another origin', `https://evil.example/i/abc#${SERVER.fingerprint}`],
    ['another fingerprint', `${SERVER.origin}/i/abc#pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`],
    ['a code with symbols', `${SERVER.origin}/i/a-b#${SERVER.fingerprint}`],
    ['a query', `${SERVER.origin}/i/abc?x=1#${SERVER.fingerprint}`],
    ['no code', `${SERVER.origin}/i/#${SERVER.fingerprint}`],
    ['text that is not a link', 'not a link'],
  ])('refuses a link with %s', (_, link) => {
    expect(invitationLink(SERVER, link)).toBeUndefined();
  });
});

describe('fetchAuditLog', () => {
  const positive = arbitrary('AuditEntry').map((entry) => ({
    ...entry,
    id: Math.max(1, entry.id),
    at: entry.at % 1e12,
    ...(entry.actorId === undefined ? {} : { actorId: Math.max(1, entry.actorId) }),
    ...(entry.targetId === undefined ? {} : { targetId: Math.max(1, entry.targetId) }),
  }));

  test.prop([positive])('accepts every entry with positive ids', (entry) => {
    expect(isAuditEntry(entry)).toBe(true);
  });

  it.each([
    ['a missing id', { id: undefined }],
    ['an action that is not text', { action: 1 }],
    ['a time that is not a number', { at: 'now' }],
    ['an actor that is not an id', { actorId: -2 }],
    ['detail that is not text', { detail: 4 }],
  ])('refuses an entry with %s', (_, change) => {
    const base = build('AuditEntry', { id: 1, at: 0, actorId: 1, targetId: 1 });
    expect(isAuditEntry(base)).toBe(true);
    expect(isAuditEntry({ ...base, ...change })).toBe(false);
  });

  it('asks for the newest page, then the page before an entry', async () => {
    const { rest, calls } = fakeRest(ok([]));
    await fetchAuditLog(rest);
    await fetchAuditLog(rest, 31);
    expect(calls.map((call) => call.path)).toEqual([
      '/audit-log?limit=50',
      '/audit-log?limit=50&before=31',
    ]);
  });
});
