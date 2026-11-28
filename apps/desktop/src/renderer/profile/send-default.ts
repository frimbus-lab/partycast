// The requests that send the default profile to one server (profiles.md §4): each field
// in turn, each only while it still follows the default, a failed one not keeping the
// others from being sent.

import type { ProfileField } from '../../shared/settings';
import type { RestResult } from '../connection/rest';
import type { ServerConnection } from '../store/server-connection';
import { pngBlob, removeMyPicture, updateMe, uploadPicture } from './api';
import type { Due } from './due';

/** What sending came to: the server's answer, or `stopped` when it stopped following. */
export type Outcome = RestResult<unknown> | 'stopped';
const SENT: Outcome = { ok: true, value: null };

export interface DefaultPorts {
  /** Whether `field` follows the default right now. */
  follows(field: ProfileField): boolean;
  /** The PNG of the default picture `digest`, or `null` if that is no longer the default. */
  picture(digest: string): Promise<Uint8Array | null>;
}

/**
 * Sends the fields of `target`; says which were sent, and how sending ended: the first
 * failure, or else `stopped` if a field stopped following the default.
 */
export async function sendDefault(
  connection: ServerConnection,
  target: Due,
  ports: DefaultPorts,
): Promise<{ outcome: Outcome; done: Due }> {
  const nickname =
    target.nickname === undefined ? SENT : await sendNickname(connection, target.nickname, ports);
  const picture =
    target.picture === undefined ? SENT : await sendPicture(connection, target.picture, ports);
  const done: Due = {
    ...(target.nickname !== undefined && sent(nickname) ? { nickname: target.nickname } : {}),
    ...(target.picture !== undefined && sent(picture) ? { picture: target.picture } : {}),
  };
  const failed = [nickname, picture].find((outcome) => outcome !== 'stopped' && !outcome.ok);
  const stopped = [nickname, picture].includes('stopped');
  return { outcome: failed ?? (stopped ? 'stopped' : SENT), done };
}

const sent = (outcome: Outcome) => outcome !== 'stopped' && outcome.ok;

function sendNickname(
  connection: ServerConnection,
  nickname: string,
  ports: DefaultPorts,
): Promise<Outcome> {
  return ports.follows('nickname')
    ? updateMe(connection.rest, { nickname })
    : Promise.resolve('stopped');
}

async function sendPicture(
  connection: ServerConnection,
  picture: string | null,
  ports: DefaultPorts,
): Promise<Outcome> {
  const { rest } = connection;
  if (picture === null) {
    if (!connection.getState().me?.avatar) {
      return SENT;
    }
    return ports.follows('picture') ? removeMyPicture(rest) : 'stopped';
  }
  // Only the picture due is uploaded, so what is recorded as sent is what the server got.
  const png = await ports.picture(picture).catch(() => null);
  if (!png) {
    return { ok: false, reason: 'unexpected' };
  }
  if (!ports.follows('picture')) {
    return 'stopped';
  }
  const uploaded = await uploadPicture(rest, pngBlob(png));
  if (!uploaded.ok || !ports.follows('picture')) {
    return uploaded.ok ? 'stopped' : uploaded;
  }
  return updateMe(rest, { avatar: uploaded.value });
}
