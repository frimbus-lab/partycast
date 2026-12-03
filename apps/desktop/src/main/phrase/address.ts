// Reaching a server to recover on from what the person typed (ADR 0003, "clients pin on
// first contact"; ADR 0033, "the address or an invitation link of any one server"):
//
// - an invitation or recovery link carries a fingerprint, which is pinned as always;
// - an address alone (`amigos.example.com`, or with `https://`): the main process reads
//   discovery and asks in a native dialog, naming the community, the origin and the
//   fingerprint, before anything else is sent. Only `https`, or `http` on a loopback host;
// - an origin this device already pins keeps its pin.
//
// A port of the recovery flow: a shared module replaces this one when joining by address
// lands, so nothing about recovering belongs here.

import { isOrigin, parseRecoveryLink } from '@partycast/identity';
import { DISCOVERY_PATH } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import { decodeDiscovery } from '../servers/decode';
import { isLoopbackHost, MAX_LINK_LENGTH, parseInvitation } from '../servers/invitation';
import type { ServerNetwork } from '../servers/network';
import { keyMatches, type ServerRegistry } from '../servers/registry';
import { failure, success } from '../servers/result';
import { type Pin, reach } from '../servers/sign-in';

/** What the person is asked before a server is pinned by its address alone. */
export interface AddressQuestion {
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
}

export interface AddressPorts {
  readonly network: ServerNetwork;
  readonly registry: Pick<ServerRegistry, 'get'>;
  readonly confirm: (question: AddressQuestion) => Promise<boolean>;
}

/** An address or link to a confirmed pin: `invalid_link`, `cancelled`, or a reach failure. */
export type PinAddress = (text: string) => Promise<Result<Pin>>;

export function pinAddress(ports: AddressPorts): PinAddress {
  return async (text) => {
    const linked = linkPin(text.trim());
    if (linked) {
      return success(linked);
    }
    const origin = originOf(text.trim());
    if (!origin) {
      return failure('invalid_link');
    }
    const pinned = ports.registry.get(origin);
    return pinned
      ? success({ origin, fingerprint: pinned.fingerprint })
      : firstContact(ports, origin);
  };
}

/** The pin an invitation or recovery link carries. */
function linkPin(text: string): Pin | undefined {
  const link = parseInvitation(text) ?? parseRecoveryLink(text);
  return link ? { origin: link.origin, fingerprint: link.fingerprint } : undefined;
}

/**
 * The origin an address names: a host with an optional port, `https://` assumed, or an
 * origin written out, with at most a trailing `/`. Plain `http` only for a loopback host.
 */
export function originOf(text: string): string | undefined {
  if (text.length === 0 || text.length > MAX_LINK_LENGTH || !/^[!-~]+$/.test(text)) {
    return undefined;
  }
  const written = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.parse(written);
  const bare =
    url !== null &&
    url.username === '' &&
    url.password === '' &&
    (url.pathname === '/' || url.pathname === '') &&
    url.search === '' &&
    url.hash === '' &&
    !/[?#@]/.test(text);
  const secure =
    url?.protocol === 'https:' || (url?.protocol === 'http:' && isLoopbackHost(url.hostname));
  const origin = bare && secure ? url.origin : undefined;
  return origin !== undefined && isOrigin(origin) ? origin : undefined;
}

async function firstContact(ports: AddressPorts, origin: string): Promise<Result<Pin>> {
  const response = await reach(() => ports.network.get(`${origin}${DISCOVERY_PATH}`));
  if (!response.ok) {
    return response;
  }
  const discovery =
    response.value.status === 200 ? decodeDiscovery(response.value.body) : undefined;
  if (!discovery) {
    return failure('not_partycast');
  }
  const { name, key, fingerprint } = discovery.server;
  if (!keyMatches(key, fingerprint)) {
    return failure('fingerprint_mismatch');
  }
  const confirmed = await ports.confirm({ name, origin, fingerprint });
  return confirmed ? success({ origin, fingerprint }) : failure('cancelled');
}
