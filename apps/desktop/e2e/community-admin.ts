// The test community's administration data, fixed for the visual scenarios: the
// invitation a new link gets. Hand-written for the same reason as the rest of the
// community: baselines need values that never change.

import { type Route, reply } from './test-server';

/** 2026-01-15 at noon UTC; the visual suite runs the app in UTC. */
const NOON = 1_768_478_400;
const HOUR = 3600;

/** `/api/v1/invitations`; a created invitation links with `link`. */
export function adminRoutes(link: () => string): Record<string, Route> {
  return {
    '/api/v1/invitations': (_url, request, response) => {
      if (request.method !== 'POST') {
        reply(response, 404, { error: 'not_found', message: '' });
        return;
      }
      const invitation = {
        id: 3,
        role: 'member',
        uses: 0,
        expiresAt: NOON + 7 * 24 * HOUR,
        createdBy: 1,
        createdAt: NOON,
      };
      reply(response, 201, { invitation, link: link() });
    },
  };
}
