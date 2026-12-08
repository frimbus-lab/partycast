// A ServerService on test doubles of its ports: a fake server, storage in memory, a
// recording allowlist and scripted confirmations.

import { vi } from 'vitest';

import { NetworkAllowlist } from '../servers/allowlist';
import type {
  Confirmations,
  ForgetRequestDetails,
  JoinRequestDetails,
  LeaveRequestDetails,
} from '../servers/confirmations';
import { formatInvitation } from '../servers/invitation';
import type { ServerNetwork } from '../servers/network';
import { RateLimit } from '../servers/rate-limit';
import type { ReachConfirmation } from '../servers/reach';
import { ServerRegistry } from '../servers/registry';
import { ServerService } from '../servers/service';
import { MemoryFile } from './devices';
import type { FakeServer } from './fake-server';
import { deviceSigner } from './servers';

export const NOW = 1_700_000_000;

/** Answers every confirmation with `answer`, recording what the user was asked. */
export class ScriptedConfirmations implements Confirmations {
  readonly asked: (
    | JoinRequestDetails
    | ForgetRequestDetails
    | LeaveRequestDetails
    | ReachConfirmation
  )[] = [];
  answer = true;

  join(details: JoinRequestDetails): Promise<boolean> {
    this.asked.push(details);
    return Promise.resolve(this.answer);
  }

  forget(details: ForgetRequestDetails): Promise<boolean> {
    this.asked.push(details);
    return Promise.resolve(this.answer);
  }

  leave(details: LeaveRequestDetails): Promise<boolean> {
    this.asked.push(details);
    return Promise.resolve(this.answer);
  }

  reach(details: ReachConfirmation): Promise<boolean> {
    this.asked.push(details);
    return Promise.resolve(this.answer);
  }
}

export async function serviceFor(server: FakeServer, storage = new MemoryFile()) {
  const registry = await ServerRegistry.load(storage);
  const allowlist = new NetworkAllowlist([]);
  const confirm = new ScriptedConfirmations();
  /** Web links the operating system delivered. */
  const opened = new Set<string>();
  const inspectLimit = new RateLimit(10, 60_000);
  /** The server answering at the origin; `reinstall` swaps it, keeping the address. */
  let current = server;
  const network: ServerNetwork = {
    get: (url) => current.get(url),
    post: (url, body) => current.post(url, body),
    delete: (url, token) => current.delete(url, token),
    send: (request) => current.send(request),
  };
  /** Hears each session on a server that lists devices. */
  const signedIn = vi.fn<(origin: string, token: string) => void>();
  /** Hear each server joined with a link, and each left. */
  const joined = vi.fn<(origin: string) => void>();
  const left = vi.fn<(entry: { origin: string }) => void>();
  const service = new ServerService({
    signedIn,
    joined,
    left,
    registry,
    network,
    sign: deviceSigner(),
    allowlist,
    confirm,
    openedByUser: (link) => opened.has(link),
    inspectLimit,
    now: () => NOW,
  });
  const link = formatInvitation({
    origin: server.origin,
    code: 'welcome',
    fingerprint: server.fingerprint,
  });
  const reinstall = (next: FakeServer) => {
    current = next;
  };
  return {
    server,
    storage,
    registry,
    allowlist,
    confirm,
    opened,
    service,
    link,
    reinstall,
    signedIn,
    joined,
    left,
  };
}
