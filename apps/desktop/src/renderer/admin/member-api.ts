// What moderators and admins do to another member's way back in (chat.md §11, §14):
// revoking one of their devices, and removing their recovery phrase. Listing the devices
// is `listMemberDevices` in recovery-api.ts, which the recovery link dialog shares.

import type { RestClient, RestResult } from '../connection/rest';

/** Signs `device` out of this server; a moderator may revoke a member's last one. */
export function revokeMemberDevice(
  rest: RestClient,
  member: number,
  device: number,
): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/members/${member}/devices/${device}`);
}

/**
 * Removes `member`'s recovery phrase and any pending change at once. The server answers
 * `204` whether or not they had one, so success says nothing about what was there.
 */
export function removeMemberRecovery(rest: RestClient, member: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/members/${member}/recovery`);
}
