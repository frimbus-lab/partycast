// Another device of a member, living only in the test process. Until the server enrolls
// devices through its API (a later pull request), its key is added to the member the way
// the server's own tests do: a row in `member_keys` of the server's database. It signs in
// with the real identity code and signs step-up proofs (identity §12) to rename or revoke.

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  formatProof,
  publicKeyString,
  type StepUp,
  signingKeyFromSeed,
  signMemberAuth,
  signStepUp,
} from '@partycast/identity';
import type { Device } from '@partycast/protocol';

export interface RestDevice {
  /** Its key id on the server (`Device.id`). */
  readonly keyId: number;
  /** Signs in; resolves the HTTP status and, on success, a token. */
  signIn(): Promise<{ status: number; token?: string; error?: string }>;
  devices(): Promise<Device[]>;
  /** Renames or revokes a device with a step-up proof; resolves the HTTP status. */
  change(stepUp: Extract<StepUp, { action: 'renameDevice' | 'revokeDevice' }>): Promise<number>;
}

/**
 * Adds a new key, in the server's database, to the member whose key the server enrolled
 * first (the first to join a fresh server), and returns that device.
 */
export function enrollDevice(invitation: string): RestDevice {
  const link = new URL(invitation);
  const key = signingKeyFromSeed(randomBytes(32));
  const publicKey = publicKeyString(key);
  const database = new DatabaseSync(join(process.env.PARTYCAST_DATA_DIR ?? '', 'partycast.db'));
  try {
    database.exec('PRAGMA busy_timeout = 5000');
    const first = database.prepare('SELECT member_id FROM member_keys ORDER BY id LIMIT 1');
    const { member_id: memberId } = first.get() as { member_id: number };
    const insert = database.prepare(
      "INSERT INTO member_keys (public_key, member_id, added_at, enrolled_via) VALUES (?, ?, unixepoch(), 'device') RETURNING id",
    );
    const { id } = insert.get(publicKey, memberId) as { id: number };
    return restDevice(link, key, id);
  } finally {
    database.close();
  }
}

function restDevice(link: URL, key: ReturnType<typeof signingKeyFromSeed>, keyId: number) {
  const { origin } = link;
  const fingerprint = link.hash.slice(1);
  const challenge = async () => {
    const clientNonce = randomBytes(32).toString('base64url');
    const response = await post(`${origin}/api/v1/auth/challenge`, { clientNonce });
    const { serverNonce, issuedAt } = (await response.json()) as {
      serverNonce: string;
      issuedAt: number;
    };
    return { origin, server: fingerprint, clientNonce, serverNonce, issuedAt };
  };
  const signIn = async () => {
    const context = await challenge();
    const body = {
      key: publicKeyString(key),
      serverNonce: context.serverNonce,
      signature: signMemberAuth(key, context),
    };
    const response = await post(`${origin}/api/v1/auth/session`, body);
    const answer = (await response.json()) as { token?: string; error?: string };
    return { status: response.status, ...answer };
  };
  // The server limits sign-ins per address, so one session serves every call.
  let session: Promise<string> | undefined;
  const token = () => {
    session ??= signIn().then((answer) => answer.token ?? '');
    return session;
  };
  const device: RestDevice = {
    keyId,
    signIn,
    devices: async () => {
      const headers = { authorization: `Bearer ${await token()}` };
      return (await (await fetch(`${origin}/api/v1/me/devices`, { headers })).json()) as Device[];
    },
    change: async (stepUp) => {
      const bearer = await token();
      const context = await challenge();
      const proof = formatProof({
        serverNonce: context.serverNonce,
        signature: signStepUp(key, context, stepUp),
      });
      const headers = {
        authorization: `Bearer ${bearer}`,
        'partycast-proof': proof,
        'content-type': 'application/json',
      };
      const url = `${origin}/api/v1/me/devices/${stepUp.keyId}`;
      const rename = stepUp.action === 'renameDevice';
      const init = rename
        ? { method: 'PATCH', headers, body: JSON.stringify({ label: stepUp.label }) }
        : { method: 'DELETE', headers };
      return (await fetch(url, init)).status;
    },
  };
  return device;
}

function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
