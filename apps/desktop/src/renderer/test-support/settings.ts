// A server with the settings endpoints, for the server settings component tests:
// invitations that revoking removes, the audit log a page at a time, a role change for
// Carla that the server refuses, and the server's version when given.

import type { AuditEntry, Invitation, ServerVersion } from '@partycast/protocol';
import { build, type Overrides } from '@partycast/testing';
import { fireEvent, screen, within } from '@testing-library/react';

import { type Answer, connectChat, ME, type Request } from './chat';
import { ORIGIN } from './render';

/** 2026-01-15 at noon UTC. */
export const NOON = 1_768_478_400;

export const MEMBERS = [
  ME,
  build('Member', { id: 2, nickname: 'Bruno', role: 'admin' }),
  build('Member', { id: 3, nickname: 'Carla', role: 'member' }),
];

/** A member invitation by Ana at noon, used once, without limits unless `fields` say so. */
export const invitation = (id: number, fields: Overrides<Invitation> = {}) =>
  build('Invitation', {
    id,
    role: 'member',
    uses: 1,
    createdAt: NOON,
    createdBy: 1,
    maxUses: undefined,
    expiresAt: undefined,
    ...fields,
  });

/** Ana creating `#room-<id>`, `id` minutes past noon. */
export const entry = (id: number) =>
  build('AuditEntry', {
    id,
    at: NOON + id * 60,
    actorId: 1,
    action: 'channelCreated',
    targetId: id,
    detail: `room-${id}`,
  });

export interface SettingsServer {
  invitations: Invitation[];
  audit: AuditEntry[];
  /** `GET /server/version`; absent, it answers 404 as servers that predate it do. */
  version?: ServerVersion;
}

/** The settings endpoints, answering from `server`, which creating and revoking change. */
export function settingsApi(server: SettingsServer) {
  return (request: Request): Answer | undefined => {
    if (request.path === '/invitations') {
      return request.method === 'GET' ? { status: 200, body: server.invitations } : create(server);
    }
    const revoked = Number(request.path.match(/^\/invitations\/(\d+)$/)?.[1]);
    if (revoked && request.method === 'DELETE') {
      const before = server.invitations.length;
      server.invitations = server.invitations.filter((i) => i.id !== revoked);
      const gone = server.invitations.length === before;
      return gone ? { status: 404, body: { error: 'not_found', message: '' } } : { status: 204 };
    }
    if (request.path === '/audit-log') {
      const before = Number(request.query.get('before') ?? Number.POSITIVE_INFINITY);
      return { status: 200, body: server.audit.filter((e) => e.id < before).slice(0, 50) };
    }
    if (request.path === '/server/version' && server.version) {
      return { status: 200, body: server.version };
    }
    if (request.method === 'PATCH' && request.path === '/members/3') {
      return { status: 403, body: { error: 'forbidden', message: '' } };
    }
    return undefined;
  };
}

function create(server: SettingsServer): Answer {
  const created = invitation(9);
  server.invitations = [created, ...server.invitations];
  return { status: 201, body: { invitation: created, link: `${ORIGIN}/i/new9#pc1-x` } };
}

/** Opens the server settings from the server menu, at `section` if given. */
export function openSettings(name = 'Server settings', section?: string) {
  fireEvent.click(screen.getByRole('button', { name: /^(Server options|Opções do servidor)$/ }));
  fireEvent.click(screen.getByRole('menuitem', { name }));
  const dialog = screen.getByRole('dialog', { name });
  if (section) {
    fireEvent.click(within(dialog).getByRole('tab', { name: section }));
  }
  return dialog;
}

/** Chooses `item` from the ⋯ menu on `member`'s row inside `scope`. */
export function chooseFor(scope: HTMLElement, member: string, item: string) {
  fireEvent.click(within(scope).getByRole('button', { name: `Options for ${member}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}

/** Ana, the owner, connected to a server with `server`'s data; Bruno is online too. */
export function connectSettings(server: SettingsServer = { invitations: [], audit: [] }) {
  return connectChat({ members: MEMBERS, online: [1, 2], answer: settingsApi(server) });
}
