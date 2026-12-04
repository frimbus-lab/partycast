// One `POST /auth/recover` (joining §7, identity §14.4): over one challenge, this device's
// member key signs the member message, and the phrase's recovery key signs the recover
// message naming that member key. The server learns the recovery public key, bound by
// both signatures to its own origin, fingerprint and challenge; nothing it receives works
// on another server. The secret is only used here, never kept.

import { type RecoveryPublicKeys, recoveryCommitment, signRecover } from '@partycast/identity';
import type { RecoverRequest } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { ServerNetwork } from '../servers/network';
import { challenge, type MemberSigner, type Pin } from '../servers/sign-in';
import type { PhraseSecret } from './secret';
import { postRecover, type Recovered } from './wire';

export interface RecoverCall {
  readonly pin: Pin;
  /** The server's key, from discovery, whose fingerprint is the pinned one. */
  readonly serverKey: string;
  readonly secret: PhraseSecret;
  /** Revokes every other key of the member. */
  readonly signOut: boolean;
  /** The keys of a new phrase, which replaces this one there at once. */
  readonly next?: RecoveryPublicKeys;
}

export async function recoverAt(
  network: ServerNetwork,
  sign: MemberSigner,
  call: RecoverCall,
): Promise<Result<Recovered>> {
  const { pin, secret } = call;
  const context = await challenge(network, pin, call.serverKey);
  if (!context.ok) {
    return context;
  }
  const { key, signature } = sign(context.value);
  const recoverySignature = secret.use((entropy) => signRecover(entropy, context.value, key));
  const body: RecoverRequest = {
    serverNonce: context.value.serverNonce,
    recoveryKey: secret.publicKeys().key,
    recoverySignature,
    key,
    signature,
    signOutDevices: call.signOut,
    ...(call.next ? { newCommitment: recoveryCommitment(pin.fingerprint, call.next.key) } : {}),
  };
  return postRecover(network, pin.origin, body);
}
