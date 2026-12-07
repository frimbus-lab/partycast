// Decoders for the server responses the sign-in client reads. Server data is untrusted:
// each decoder checks exactly the fields the client uses and ignores the rest, so newer
// servers that add fields keep working (docs/spec/discovery.md, compatibility rules).

import type {
  AccessMode,
  Challenge,
  IdentityFeature,
  MediaFeature,
  Member,
  ProtocolRange,
  Role,
} from '@partycast/protocol';
import { isDigest } from '../../shared/profile';
import { isLoopbackHost } from './invitation';

export { decodeErrorCode } from '../../shared/error-code';

/** The parts of the discovery document a client checks before signing in. */
export interface DiscoveryEssentials {
  readonly protocol: ProtocolRange;
  readonly server: { readonly name: string; readonly key: string; readonly fingerprint: string };
  /** Diagnostic only; empty when the server sent none. */
  readonly softwareVersion: string;
  /** The media features offered, known ones only; none from servers without media. */
  readonly media: readonly MediaFeature[];
  /** Where clients reach LiveKit; absent when the server proxies it on its own origin. */
  readonly livekitUrl?: string;
  /** Whether `identity.features` lists `devices` (discovery.md, identity features). */
  readonly devices: boolean;
  /** Whether `identity.features` lists `pairing`: the server relays linking (joining §6). */
  readonly pairing: boolean;
  /** Whether `identity.features` lists `inbox`: it carries sibling messages (chat.md §13). */
  readonly inbox: boolean;
  /** Whether `identity.features` lists `recoveryLinks` (chat.md §12, joining §5). */
  readonly recoveryLinks: boolean;
  /** Whether `identity.features` lists `recovery`: members commit phrases (chat.md §14). */
  readonly recovery: boolean;
  /** The ways to join it announces that this client knows, once each (joining §4). */
  readonly access: readonly AccessMode[];
}

export interface DecodedSession {
  readonly token: string;
  readonly expiresAt: number;
  readonly member: Member;
}

const MEDIA_FEATURES: Readonly<Record<MediaFeature, true>> = {
  voice: true,
  camera: true,
  screenShare: true,
  watchLinks: true,
};

const ROLES: Readonly<Record<Role, true>> = {
  owner: true,
  admin: true,
  moderator: true,
  member: true,
  newMember: true,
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
    ...decodeMedia(isRecord(body) ? body.media : undefined),
    devices: offers(isRecord(body) ? body.identity : undefined, 'devices'),
    pairing: offers(isRecord(body) ? body.identity : undefined, 'pairing'),
    inbox: offers(isRecord(body) ? body.identity : undefined, 'inbox'),
    recoveryLinks: offers(isRecord(body) ? body.identity : undefined, 'recoveryLinks'),
    recovery: offers(isRecord(body) ? body.identity : undefined, 'recovery'),
    access: decodeAccess(isRecord(body) ? body.access : undefined),
  };
}

const ACCESS_MODES: Readonly<Record<AccessMode, true>> = {
  invite: true,
  request: true,
  password: true,
  open: true,
};

/** `access`, keeping the modes this client knows, once each; anything else is none. */
function decodeAccess(access: unknown): readonly AccessMode[] {
  const known = Array.isArray(access)
    ? access.filter(
        (mode): mode is AccessMode => typeof mode === 'string' && Object.hasOwn(ACCESS_MODES, mode),
      )
    : [];
  return [...new Set(known)];
}

/** Whether `identity.features` lists `feature`; an absent or malformed `identity` offers none. */
function offers(identity: unknown, feature: IdentityFeature): boolean {
  const { features } = isRecord(identity) ? identity : {};
  return Array.isArray(features) && features.includes(feature);
}

/**
 * `media.features`, keeping the features this client knows, once each, and
 * `media.livekitUrl` when it is a URL the client may connect to (discovery.md). A server
 * whose `media` lacks `features` predates them and offers none: chat only.
 */
function decodeMedia(media: unknown): Pick<DiscoveryEssentials, 'media' | 'livekitUrl'> {
  const { features, livekitUrl } = isRecord(media) ? media : {};
  const known = Array.isArray(features)
    ? features.filter(
        (feature): feature is MediaFeature =>
          typeof feature === 'string' && Object.hasOwn(MEDIA_FEATURES, feature),
      )
    : [];
  const url = decodeLivekitUrl(livekitUrl);
  return { media: [...new Set(known)], ...(url ? { livekitUrl: url } : {}) };
}

/** Longest LiveKit URL accepted. */
const MAX_LIVEKIT_URL = 2048;

/**
 * A LiveKit URL over TLS, `https` or `wss`, or in plain text to a loopback host, as
 * identity spec §2 allows for servers; without credentials. Anything else is ignored, and
 * the client connects to the server's own origin.
 */
function decodeLivekitUrl(value: unknown): string | undefined {
  const url =
    typeof value === 'string' && value.length <= MAX_LIVEKIT_URL ? URL.parse(value) : null;
  // No URL, or one with credentials.
  if (url?.username !== '' || url.password !== '') {
    return undefined;
  }
  const secure = url.protocol === 'https:' || url.protocol === 'wss:';
  const loopback =
    (url.protocol === 'http:' || url.protocol === 'ws:') && isLoopbackHost(url.hostname);
  return secure || loopback ? url.href : undefined;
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
  const { id, nickname, role, joinedAt, avatar } = isRecord(value) ? value : {};
  if (!isUnixSeconds(id) || typeof nickname !== 'string' || typeof role !== 'string') {
    return undefined;
  }
  if (!isUnixSeconds(joinedAt)) {
    return undefined;
  }
  const known = Object.hasOwn(ROLES, role) ? (role as Role) : 'member';
  // A picture is a SHA-256 digest (profiles.md); anything else is dropped, not trusted.
  const picture = isDigest(avatar) ? { avatar } : {};
  return { id, nickname, role: known, joinedAt, ...picture };
}
