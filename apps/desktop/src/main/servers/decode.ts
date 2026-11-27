// Decoders for the server responses the sign-in client reads. Server data is untrusted:
// each decoder checks exactly the fields the client uses and ignores the rest, so newer
// servers that add fields keep working (docs/spec/discovery.md, compatibility rules).

import type { Challenge, Member, ProtocolRange, Role } from '@partycast/protocol';

export { decodeErrorCode } from '../../shared/error-code';

/** The parts of the discovery document a client checks before signing in. */
export interface DiscoveryEssentials {
  readonly protocol: ProtocolRange;
  readonly server: { readonly name: string; readonly key: string; readonly fingerprint: string };
  /** Diagnostic only; empty when the server sent none. */
  readonly softwareVersion: string;
}

export interface DecodedSession {
  readonly token: string;
  readonly expiresAt: number;
  readonly member: Member;
}

const ROLES: Readonly<Record<Role, true>> = {
  owner: true,
  admin: true,
  moderator: true,
  member: true,
};

type Fields = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isUnixSeconds = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

export function decodeDiscovery(body: unknown): DiscoveryEssentials | undefined {
  const { protocol, server } = isRecord(body) ? body : {};
  if (!isRecord(protocol) || !isRecord(server)) {
    return undefined;
  }
  const { min, max } = protocol;
  const { name, key, fingerprint, softwareVersion } = server;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
    return undefined;
  }
  if (typeof name !== 'string' || typeof key !== 'string' || typeof fingerprint !== 'string') {
    return undefined;
  }
  return {
    protocol: { min: min as number, max: max as number },
    server: { name, key, fingerprint },
    softwareVersion: typeof softwareVersion === 'string' ? softwareVersion.slice(0, 64) : '',
  };
}

export function decodeChallenge(body: unknown): Challenge | undefined {
  const { serverNonce, issuedAt, proof } = isRecord(body) ? body : {};
  if (typeof serverNonce !== 'string' || typeof proof !== 'string' || !isUnixSeconds(issuedAt)) {
    return undefined;
  }
  return { serverNonce, issuedAt, proof };
}

export function decodeSession(body: unknown): DecodedSession | undefined {
  const { token, expiresAt, member } = isRecord(body) ? body : {};
  const decodedMember = decodeMember(member);
  if (typeof token !== 'string' || !isUnixSeconds(expiresAt) || !decodedMember) {
    return undefined;
  }
  return { token, expiresAt, member: decodedMember };
}

/**
 * A role this client does not know reads as `member`, the least privileged one: clients
 * ignore unknown enum values rather than fail, and must never assume more rights.
 */
function decodeMember(value: unknown): Member | undefined {
  const { id, nickname, role, joinedAt } = isRecord(value) ? value : {};
  if (!isUnixSeconds(id) || typeof nickname !== 'string' || typeof role !== 'string') {
    return undefined;
  }
  if (!isUnixSeconds(joinedAt)) {
    return undefined;
  }
  return { id, nickname, role: Object.hasOwn(ROLES, role) ? (role as Role) : 'member', joinedAt };
}
