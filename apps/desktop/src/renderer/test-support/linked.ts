// What the main process reports of the person's devices, pairings and recovery phrase, for
// renderer tests. These are the bridge's own types, not wire types, so they have no
// factory in @partycast/testing; every field is fixed here, and a test overrides only
// the ones it is about.

import type { LinkingState, LinkServerProgress } from '../../shared/device-linking';
import type { DeviceOnServer, LinkedDevice } from '../../shared/linked-devices';
import type { PhraseStatus, ServerPhrase } from '../../shared/recovery-phrase';

export const AMIGOS = { origin: 'https://amigos.example.com', name: 'Os Amigos' } as const;
export const GUILDA = { origin: 'https://guilda.example.com', name: 'A Guilda' } as const;

/** 2027-01-15 08:00 UTC, the fake clock's start: days are counted from it. */
export const NOW = 1_800_000_000;
export const DAY = 86_400;

export function onServer(
  server: { origin: string; name: string },
  fields: Partial<DeviceOnServer> = {},
): DeviceOnServer {
  return { ...server, standing: 'enrolled', ...fields };
}

export function linkedDevice(ref: string, fields: Partial<LinkedDevice> = {}): LinkedDevice {
  return {
    ref,
    current: false,
    known: true,
    label: null,
    linkedAt: null,
    linkedBy: null,
    lastActiveAt: null,
    servers: [onServer(AMIGOS)],
    ...fields,
  };
}

export function serverPhrase(
  server: { origin: string; name: string },
  phrase: ServerPhrase['phrase'] = { state: 'none' },
): ServerPhrase {
  return { ...server, phrase };
}

export function phraseStatus(fields: Partial<PhraseStatus> = {}): PhraseStatus {
  return {
    kept: false,
    pendingChange: null,
    servers: [serverPhrase(AMIGOS)],
    nudge: null,
    ...fields,
  };
}

export function linkServer(
  server: { origin: string; name: string },
  fields: Partial<LinkServerProgress> = {},
): LinkServerProgress {
  return { ...server, status: 'pending', ...fields };
}

export function linkingState(fields: Partial<LinkingState> = {}): LinkingState {
  return { role: 'host', relay: AMIGOS, phase: 'waiting', peer: null, servers: [], ...fields };
}
