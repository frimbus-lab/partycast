// Leaving a joined server (chat.md §9): sign in, then `DELETE /api/v1/me`. A server
// that no longer knows this key, because the member was removed or banned, has nothing
// left to leave, so that counts as left.

import { API_V1 } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { ServerNetwork } from './network';
import { success } from './result';
import { type MemberSigner, type Pin, reach, serverFailure, signIn } from './sign-in';

/** Sign-in failures that mean the membership is already gone. */
const GONE: ReadonlySet<string> = new Set(['not_a_member', 'banned']);

export async function leaveServer(
  network: ServerNetwork,
  pin: Pin,
  sign: MemberSigner,
): Promise<Result<null>> {
  const signedIn = await signIn(network, pin, sign);
  if (!signedIn.ok) {
    return GONE.has(signedIn.reason) ? success(null) : signedIn;
  }
  const { token } = signedIn.value.session;
  const response = await reach(() => network.delete(`${pin.origin}${API_V1}/me`, token));
  if (!response.ok) {
    return response;
  }
  const { status } = response.value;
  return status === 204 || status === 401 ? success(null) : serverFailure(response.value);
}
