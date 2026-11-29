// The test community's administration data, fixed for the visual scenarios: two usable
// invitations, the link a new one gets, a ban and a short audit log. Hand-written for the same
// reason as the rest of the community: baselines need values that never change.

import type { ServerResponse } from 'node:http';

import { type Route, reply } from './test-server';

/** 2026-01-15 at noon UTC; the visual suite runs the app in UTC. */
const NOON = 1_768_478_400;
const HOUR = 3600;

const invitations = [
  {
    id: 2,
    role: 'member',
    uses: 3,
    maxUses: 10,
    expiresAt: NOON + 7 * 24 * HOUR,
    createdBy: 1,
    createdAt: NOON,
  },
  { id: 1, role: 'moderator', uses: 1, createdAt: NOON - 24 * HOUR },
];

/** Someone banned by Ana three hours before noon. */
const bans = [
  { id: 1, memberId: 6, nickname: 'Fabi', role: 'member', bannedBy: 1, bannedAt: NOON - 3 * HOUR },
];

const audit = [
  { id: 8, at: NOON + 4 * HOUR, actorId: 1, action: 'memberBanned', targetId: 6, detail: 'Fabi' },
  { id: 7, at: NOON + 3 * HOUR, actorId: 4, action: 'memberKicked', targetId: 7, detail: 'Gil' },
  {
    id: 6,
    at: NOON + 2 * HOUR,
    actorId: 1,
    action: 'roleChanged',
    targetId: 4,
    detail: 'moderator',
  },
  { id: 5, at: NOON + HOUR, actorId: 4, action: 'messageDeleted', targetId: 21, detail: '3' },
  { id: 4, at: NOON, actorId: 1, action: 'invitationCreated', targetId: 2, detail: 'member' },
  { id: 3, at: NOON - HOUR, actorId: 2, action: 'channelCreated', targetId: 3, detail: 'clips' },
  { id: 2, at: NOON - 2 * HOUR, actorId: 5, action: 'memberJoined', targetId: 5, detail: 'member' },
  { id: 1, at: NOON - 24 * HOUR, action: 'invitationCreated', targetId: 1, detail: 'moderator' },
];

/** `/api/v1/invitations` and `/api/v1/audit-log`; a created invitation links with `link`. */
export function adminRoutes(link: () => string): Record<string, Route> {
  return {
    '/api/v1/invitations': (_url, request, response: ServerResponse) => {
      if (request.method === 'POST') {
        const invitation = {
          id: 3,
          role: 'member',
          uses: 0,
          expiresAt: NOON + 7 * 24 * HOUR,
          createdBy: 1,
          createdAt: NOON,
        };
        reply(response, 201, { invitation, link: link() });
      } else {
        reply(response, 200, invitations);
      }
    },
    '/api/v1/audit-log': (_url, _request, response) => reply(response, 200, audit),
    '/api/v1/bans': (_url, _request, response) => reply(response, 200, bans),
    // A server with approval, whose welcome channel is #general (ADR 0023).
    '/api/v1/server': (_url, _request, response) => reply(response, 200, { welcomeChannelId: 1 }),
  };
}
