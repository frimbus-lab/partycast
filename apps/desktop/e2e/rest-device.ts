// Another device of the app's member, living only in the test process. The app links it
// through the server's real pairing relay (ADR 0030): the app opens the slot and creates
// the device invitation after its native dialogs, and this device redeems it with
// `enroll` (rest-pairing.ts). It then signs in with the real identity code and signs
// step-up proofs (identity §12) to rename or revoke.

import { randomBytes } from 'node:crypto';

import {
  deriveMemberSeed,
  formatProof,
  type PairingInvite,
  parsePairingInvite,
  publicKeyString,
  type StepUp,
  signingKeyFromSeed,
  signMemberAuth,
  signStepUp,
} from '@partycast/identity';
import type { Device } from '@partycast/protocol';
import { expect, type Page } from '@playwright/test';

import { type LinkedRestDevice, linkAsGuest } from './rest-pairing';

export interface RestDevice {
  /** Its key id on the server (`Device.id`). */
  readonly keyId: number;
  /** The digits it compared, and the settings the app shared. */
  readonly linked: LinkedRestDevice;
  /** Signs in; resolves the HTTP status and, on success, a token. */
  signIn(): Promise<{ status: number; token?: string; error?: string }>;
  devices(): Promise<Device[]>;
  /** Renames or revokes a device with a step-up proof; resolves the HTTP status. */
  change(stepUp: Extract<StepUp, { action: 'renameDevice' | 'revokeDevice' }>): Promise<number>;
  /**
   * Commits a recovery phrase with a step-up proof (chat.md §14): a random commitment,
   * since no test recovers with it. Resolves the HTTP status: 200 at once, 202 waiting.
   */
  setRecovery(): Promise<number>;
  /** The member's recovery as this device sees it (`GET /me/recovery`). */
  recovery(): Promise<{ set: boolean; pending?: unknown }>;
}

/**
 * Links a new device called `label` to the app's member on the server it relays through.
 * The app's native dialogs must already be answered (`answerDialogs`).
 */
export async function linkDevice(page: Page, label: string): Promise<RestDevice> {
  const started = await page.evaluate(() => window.partycast.linking.start());
  if (started.outcome !== 'started') {
    throw new Error(`The app could not start linking: ${started.outcome}`);
  }
  const invite = parsePairingInvite(started.invite.code) as PairingInvite;
  const linked = await linkAsGuest(invite, label);
  await expect
    .poll(() => page.evaluate(async () => (await window.partycast.linking.state())?.phase))
    .toBe('done');
  return restDevice(linked);
}

type Key = ReturnType<typeof signingKeyFromSeed>;

function restDevice(linked: LinkedRestDevice): RestDevice {
  const key = signingKeyFromSeed(deriveMemberSeed(linked.seed, linked.fingerprint));
  const signIn = () => signInWith(linked, key);
  // The server limits sign-ins per address, so the session enrolling opened serves every call.
  const token = () => Promise.resolve(linked.token);
  return {
    keyId: linked.keyId,
    linked,
    signIn,
    devices: async () => {
      const headers = { authorization: `Bearer ${await token()}` };
      const response = await fetch(`${linked.origin}/api/v1/me/devices`, { headers });
      return (await response.json()) as Device[];
    },
    change: async (stepUp) => changeDevice({ linked, key, token: await token(), stepUp }),
    setRecovery: async () => setRecovery({ linked, key, token: await token() }),
    recovery: async () => {
      const headers = { authorization: `Bearer ${await token()}` };
      const response = await fetch(`${linked.origin}/api/v1/me/recovery`, { headers });
      return (await response.json()) as { set: boolean; pending?: unknown };
    },
  };
}

/** A fresh challenge's context, for a sign-in or a step-up proof. */
async function challenge({ origin, fingerprint }: LinkedRestDevice) {
  const clientNonce = randomBytes(32).toString('base64url');
  const response = await post(`${origin}/api/v1/auth/challenge`, { clientNonce });
  const { serverNonce, issuedAt } = (await response.json()) as {
    serverNonce: string;
    issuedAt: number;
  };
  return { origin, server: fingerprint, clientNonce, serverNonce, issuedAt };
}

async function signInWith(linked: LinkedRestDevice, key: Key) {
  const context = await challenge(linked);
  const body = {
    key: publicKeyString(key),
    serverNonce: context.serverNonce,
    signature: signMemberAuth(key, context),
  };
  const response = await post(`${linked.origin}/api/v1/auth/session`, body);
  const answer = (await response.json()) as { token?: string; error?: string };
  return { status: response.status, ...answer };
}

async function changeDevice(request: {
  linked: LinkedRestDevice;
  key: Key;
  token: string;
  stepUp: Extract<StepUp, { action: 'renameDevice' | 'revokeDevice' }>;
}): Promise<number> {
  const { linked, key, token, stepUp } = request;
  const context = await challenge(linked);
  const signature = signStepUp(key, context, stepUp);
  const headers = {
    authorization: `Bearer ${token}`,
    'partycast-proof': formatProof({ serverNonce: context.serverNonce, signature }),
    'content-type': 'application/json',
  };
  const url = `${linked.origin}/api/v1/me/devices/${stepUp.keyId}`;
  const init =
    stepUp.action === 'renameDevice'
      ? { method: 'PATCH', headers, body: JSON.stringify({ label: stepUp.label }) }
      : { method: 'DELETE', headers };
  return (await fetch(url, init)).status;
}

async function setRecovery(request: { linked: LinkedRestDevice; key: Key; token: string }) {
  const { linked, key, token } = request;
  const commitment = randomBytes(32).toString('base64url');
  const context = await challenge(linked);
  const signature = signStepUp(key, context, { action: 'recovery', commitment });
  const headers = {
    authorization: `Bearer ${token}`,
    'partycast-proof': formatProof({ serverNonce: context.serverNonce, signature }),
    'content-type': 'application/json',
  };
  const body = JSON.stringify({ commitment });
  const response = await fetch(`${linked.origin}/api/v1/me/recovery`, {
    method: 'PUT',
    headers,
    body,
  });
  return response.status;
}

function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
