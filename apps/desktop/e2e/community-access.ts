// The test community's access and members' devices (chat.md §11, §14, joining.md §4),
// fixed for the visual scenarios: a server password that new members join with, requests
// taken, and Carla's two devices. Hand-written for the same reason as the rest of the
// community: baselines need values that never change.

import { type Route, reply, replyEmpty } from './test-server';

/** 2026-01-15 at noon UTC; the visual suite runs the app in UTC. */
const NOON = 1_768_478_400;
const DAY = 86_400;

/** What discovery announces with access on. */
export const ACCESS_OFFERS = {
  features: ['devices', 'recovery'],
  access: ['invite', 'password', 'request'],
} as const;

const devices = [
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
    lastSeenAt: NOON - 40 * DAY,
    current: false,
  },
];

/**
 * Ana's own devices: this one, and a laptop she linked. The app links this device on the
 * day the suite runs, so their last activity counts from that day too, not from NOON.
 */
function ownDevices() {
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
  return [
    {
      id: 1,
      label: null,
      enrolledVia: 'join',
      addedAt: NOON - 60 * DAY,
      lastSeenAt: today,
      current: true,
    },
    {
      id: 2,
      label: 'Laptop',
      enrolledVia: 'device',
      addedAt: NOON - 20 * DAY,
      addedBy: 1,
      lastSeenAt: today - 3 * DAY,
      current: false,
    },
  ];
}

export function accessRoutes(): Record<string, Route> {
  return {
    '/api/v1/server/access': (_url, _request, response) =>
      reply(response, 200, { password: { set: true, role: 'newMember', changedAt: NOON } }),
    '/api/v1/members/3/devices': (_url, _request, response) => reply(response, 200, devices),
    '/api/v1/me/devices': (_url, _request, response) => reply(response, 200, ownDevices()),
    '/api/v1/me/recovery': (_url, _request, response) => reply(response, 200, { set: false }),
    '/api/v1/server/password': (_url, _request, response) => replyEmpty(response),
  };
}
