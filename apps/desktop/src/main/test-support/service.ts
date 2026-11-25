// A ServerService on test doubles of its ports: a fake server, storage in memory, a
// recording allowlist and scripted confirmations.

import type { ServerSummary } from '../../shared/servers';
import { NetworkAllowlist } from '../servers/allowlist';
import type { Confirmations, JoinRequestDetails } from '../servers/confirmations';
import { formatInvitation } from '../servers/invitation';
import { RateLimit } from '../servers/rate-limit';
import { ServerRegistry } from '../servers/registry';
import { ServerService } from '../servers/service';
import type { FakeServer } from './fake-server';
import { deviceSigner, MemoryStorage } from './servers';

export const NOW = 1_700_000_000;

/** Answers every confirmation with `answer`, recording what the user was asked. */
export class ScriptedConfirmations implements Confirmations {
  readonly asked: (JoinRequestDetails | ServerSummary)[] = [];
  answer = true;

  join(details: JoinRequestDetails): Promise<boolean> {
    this.asked.push(details);
    return Promise.resolve(this.answer);
  }

  forget(server: ServerSummary): Promise<boolean> {
    this.asked.push(server);
    return Promise.resolve(this.answer);
  }
}

export async function serviceFor(server: FakeServer, storage = new MemoryStorage()) {
  const registry = await ServerRegistry.load(storage);
  const allowlist = new NetworkAllowlist([]);
  const confirm = new ScriptedConfirmations();
  /** Web links the operating system delivered. */
  const opened = new Set<string>();
  const inspectLimit = new RateLimit(10, 60_000);
  const service = new ServerService({
    registry,
    network: server,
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
  return { server, storage, registry, allowlist, confirm, opened, service, link };
}
