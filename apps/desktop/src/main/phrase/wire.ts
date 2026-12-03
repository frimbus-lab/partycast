// The member's recovery phrase endpoints (chat.md §14) and recovering with it (joining §7),
// called by the main process on a session of its own. Server data is untrusted: a
// `Recovery` that does not decode is a failure, an unknown pending action reads as
// `unknown`, and a snapshot is only ever handed to `openSnapshot`, which checks it.

import type { RecoverRequest, Recovery } from '@partycast/protocol';
import { API_V1 } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { OnSession } from '../devices/wire';
import { type DecodedSession, decodeSession } from '../servers/decode';
import type { ServerNetwork } from '../servers/network';
import { success } from '../servers/result';
import { reach, serverFailure } from '../servers/sign-in';

/** A `Recovery`, with an action this client does not know read as `unknown`. */
export interface PhraseState {
  readonly set: boolean;
  readonly pending?: {
    readonly action: 'set' | 'replace' | 'remove' | 'unknown';
    readonly effectiveAt: number;
    readonly requestedBy: number;
    readonly approvable: boolean;
  };
}

/** Whether a change took effect (`200`) or waits (`202`). */
export type Committed = 'set' | 'waits';

const url = (origin: string, path: string) => `${origin}${API_V1}${path}`;

export async function getPhrase(
  network: ServerNetwork,
  on: OnSession,
): Promise<Result<PhraseState>> {
  const { origin, token } = on;
  const response = await reach(() =>
    network.send({ method: 'GET', url: url(origin, '/me/recovery'), token }),
  );
  if (!response.ok) {
    return response;
  }
  const state = response.value.status === 200 ? decodePhrase(response.value.body) : undefined;
  return state ? success(state) : serverFailure(response.value);
}

/** `PUT /me/recovery` with the commitment, or `DELETE` with `null`, and a step-up proof. */
export async function changePhrase(
  network: ServerNetwork,
  request: OnSession & { readonly commitment: string | null; readonly proof: string },
): Promise<Result<Committed>> {
  const { origin, token, commitment, proof } = request;
  const target = url(origin, '/me/recovery');
  const response = await reach(() =>
    commitment === null
      ? network.send({ method: 'DELETE', url: target, token, proof })
      : network.send({ method: 'PUT', url: target, token, proof, body: { commitment } }),
  );
  if (!response.ok) {
    return response;
  }
  const { status } = response.value;
  if (status === 200 || status === 202) {
    return success(status === 200 ? 'set' : 'waits');
  }
  return serverFailure(response.value);
}

/** `POST /me/recovery/pending/approval` with a proof over the pending commitment. */
export function approvePhrase(
  network: ServerNetwork,
  request: OnSession & { readonly proof: string },
): Promise<Result<null>> {
  const { origin, token, proof } = request;
  const target = url(origin, '/me/recovery/pending/approval');
  return expect(200, () => network.send({ method: 'POST', url: target, token, proof }));
}

/** `DELETE /me/recovery/pending`: no proof, since it keeps the phrase as it is. */
export function cancelPending(network: ServerNetwork, on: OnSession): Promise<Result<null>> {
  const target = url(on.origin, '/me/recovery/pending');
  return expect(204, () => network.send({ method: 'DELETE', url: target, token: on.token }));
}

/** `PUT /me/recovery/snapshot`. */
export function putSnapshot(
  network: ServerNetwork,
  request: OnSession & { readonly sealed: string },
): Promise<Result<null>> {
  const { origin, token, sealed } = request;
  const target = url(origin, '/me/recovery/snapshot');
  const body = { sealed };
  return expect(204, () => network.send({ method: 'PUT', url: target, token, body }));
}

/** A recovered session, with the sealed snapshot the server returned, if any. */
export interface Recovered {
  readonly session: DecodedSession;
  readonly snapshot?: string;
}

/** `POST /auth/recover` (joining §7). */
export async function postRecover(
  network: ServerNetwork,
  origin: string,
  body: RecoverRequest,
): Promise<Result<Recovered>> {
  const response = await reach(() => network.post(url(origin, '/auth/recover'), body));
  if (!response.ok) {
    return response;
  }
  const { status, body: answer } = response.value;
  const session = status === 200 ? decodeSession(answer) : undefined;
  if (!session) {
    return serverFailure(response.value);
  }
  const { snapshot } = answer as { snapshot?: unknown };
  return success({ session, ...(typeof snapshot === 'string' ? { snapshot } : {}) });
}

async function expect(
  status: number,
  send: () => ReturnType<ServerNetwork['send']>,
): Promise<Result<null>> {
  const response = await reach(send);
  if (!response.ok) {
    return response;
  }
  return response.value.status === status ? success(null) : serverFailure(response.value);
}

const ACTIONS = new Set(['set', 'replace', 'remove']);

/** A `Recovery` body, or `undefined` when it is not one. */
export function decodePhrase(body: unknown): PhraseState | undefined {
  const { set, pending } = isRecord(body) ? (body as Partial<Recovery>) : {};
  if (typeof set !== 'boolean') {
    return undefined;
  }
  if (pending === undefined) {
    return { set };
  }
  const { action, effectiveAt, requestedBy, approvable } = isRecord(pending) ? pending : {};
  const valid =
    typeof action === 'string' &&
    isWireInteger(effectiveAt) &&
    isWireInteger(requestedBy) &&
    typeof approvable === 'boolean';
  if (!valid) {
    return undefined;
  }
  const known = ACTIONS.has(action) ? (action as 'set' | 'replace' | 'remove') : 'unknown';
  return { set, pending: { action: known, effectiveAt, requestedBy, approvable } };
}

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
