// The test community's recovery links (chat.md §11, §12), fixed for the visual scenarios:
// Carla's two devices, one seen today, so the dialog warns; her usable link; and the link
// a new one gets. Hand-written for the same reason as the rest of the community.

import { type Route, reply, type TestServer } from './test-server';

/** 2026-01-15 at noon UTC; the visual suite runs the app in UTC. */
const NOON = 1_768_478_400;
const DAY = 86_400;
const CODE = 'ucq2fi5euwtkpkfjvkv2zlnov4';

const links = [
  {
    id: 2,
    memberId: 3,
    createdBy: 1,
    createdAt: NOON,
    expiresAt: NOON + DAY,
    signOutDevices: true,
  },
];

/** Today at 00:00 UTC, as the server reports a device seen today. */
const today = () => Math.floor(Date.now() / 1000 / DAY) * DAY;

export function recoveryRoutes(server: () => TestServer): Record<string, Route> {
  return {
    '/api/v1/recovery-links': (_url, _request, response) => reply(response, 200, links),
    '/api/v1/members/3/devices': (_url, _request, response) =>
      reply(response, 200, [
        {
          id: 4,
          label: 'Laptop',
          enrolledVia: 'join',
          addedAt: NOON - 90 * DAY,
          lastSeenAt: NOON - 40 * DAY,
          current: false,
        },
        {
          id: 7,
          label: 'Phone',
          enrolledVia: 'device',
          addedAt: NOON - 30 * DAY,
          addedBy: 4,
          lastSeenAt: today(),
          current: false,
        },
      ]),
    '/api/v1/members/3/recovery-links': (_url, _request, response) => {
      const { origin, fingerprint } = server();
      const link = `${origin}/r/${CODE}#${fingerprint}`;
      reply(response, 201, { id: 3, link, expiresAt: NOON + DAY });
    },
  };
}

/** A recovery link to `server`, as an admin would send it. */
export function recoveryLink(server: TestServer): string {
  return `${server.origin}/r/${CODE}#${server.fingerprint}`;
}
