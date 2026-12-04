// The server calls linking makes: opening a pairing slot (joining §6), making a device
// invitation with a step-up proof (chat.md §11), and the relay's discovery document as a
// guest reads it, before it pins anything. Server data is untrusted and decoded strictly.

import { isOrigin } from '@partycast/identity';
import { API_V1, DISCOVERY_PATH } from '@partycast/protocol';

import { CLIENT_PROTOCOL, type Result } from '../../shared/servers';
import type { OnSession } from '../devices/wire';
import { decodeDiscovery } from '../servers/decode';
import type { ServerNetwork } from '../servers/network';
import { keyMatches } from '../servers/registry';
import { failure, success } from '../servers/result';
import { reach, serverFailure } from '../servers/sign-in';
import { isRecord } from './channel';
import { isWireInteger } from './messages';

/** A device invitation lives a day: the new device redeems it at once, or after a retry. */
export const INVITATION_LIFETIME_S = 24 * 60 * 60;

const SLOT_TEXT = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const CODE_TEXT = /^[a-z2-7]{26}$/;

export interface OpenedSlot {
  readonly slot: string;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/** `POST /pairing` on a session: a slot for this member. */
export async function openSlot(
  network: ServerNetwork,
  { origin, token }: OnSession,
): Promise<Result<OpenedSlot>> {
  const url = `${origin}${API_V1}/pairing`;
  const response = await reach(() => network.send({ method: 'POST', url, token, body: {} }));
  if (!response.ok) {
    return response;
  }
  const { status, body } = response.value;
  const { slot, expiresAt } = isRecord(body) ? body : {};
  const valid = status === 201 && typeof slot === 'string' && SLOT_TEXT.test(slot);
  return valid && isWireInteger(expiresAt)
    ? success({ slot, expiresAt })
    : serverFailure(response.value);
}

/** `POST /me/device-invitations` with a step-up proof: the code, shown this once. */
export async function createDeviceInvitation(
  network: ServerNetwork,
  request: OnSession & { readonly proof: string },
): Promise<Result<string>> {
  const made = await makeDeviceInvitation(network, {
    ...request,
    expiresIn: INVITATION_LIFETIME_S,
  });
  return made.ok ? success(made.value.code) : made;
}

/** A device invitation's code, and when it expires (Unix seconds). */
export interface MadeInvitation {
  readonly code: string;
  readonly expiresAt: number;
}

/** `POST /me/device-invitations` living `expiresIn` seconds, with a step-up proof. */
export async function makeDeviceInvitation(
  network: ServerNetwork,
  request: OnSession & { readonly proof: string; readonly expiresIn: number },
): Promise<Result<MadeInvitation>> {
  const { origin, token, proof, expiresIn } = request;
  const url = `${origin}${API_V1}/me/device-invitations`;
  const body = { expiresIn };
  const response = await reach(() => network.send({ method: 'POST', url, token, body, proof }));
  if (!response.ok) {
    return response;
  }
  const { status, body: answer } = response.value;
  const { code, expiresAt } = isRecord(answer) ? answer : {};
  const valid = status === 201 && typeof code === 'string' && CODE_TEXT.test(code);
  return valid && isWireInteger(expiresAt)
    ? success({ code, expiresAt })
    : serverFailure(response.value);
}

/** What a guest learns of a relay before it trusts anything: its name and fingerprint. */
export interface RelayDiscovery {
  readonly name: string;
  readonly fingerprint: string;
  readonly pairing: boolean;
}

/**
 * The relay's discovery document, unpinned: its key must match the fingerprint it
 * states, and its protocol range include this client's. Nothing is signed; the digits,
 * not the relay, authenticate the other device (identity §15.1).
 */
export async function discoverRelay(
  network: ServerNetwork,
  origin: string,
): Promise<Result<RelayDiscovery>> {
  if (!isOrigin(origin)) {
    return failure('invalid_link');
  }
  const response = await reach(() => network.get(`${origin}${DISCOVERY_PATH}`));
  if (!response.ok) {
    return response;
  }
  const discovery =
    response.value.status === 200 ? decodeDiscovery(response.value.body) : undefined;
  if (!discovery || !keyMatches(discovery.server.key, discovery.server.fingerprint)) {
    return failure('not_partycast');
  }
  const { protocol, server, pairing } = discovery;
  if (protocol.min > CLIENT_PROTOCOL || protocol.max < CLIENT_PROTOCOL) {
    const update = protocol.min > CLIENT_PROTOCOL ? 'app' : 'server';
    return { ok: false, reason: 'incompatible', update };
  }
  return success({ name: server.name, fingerprint: server.fingerprint, pairing });
}
