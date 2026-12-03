// The three flows of the secure window, wired to the servers: making (or replacing) a
// phrase, recovering with one, and checking one.

import type { FlowOutcome, PhraseFlow, PhraseProgress } from '../../shared/recovery-phrase';
import type { RecoveryKeys } from '../devices/directory-file';
import type { StepUpService } from '../devices/step-up';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry } from '../servers/registry';
import { success } from '../servers/result';
import type { ServerService } from '../servers/service';
import type { MemberSigner } from '../servers/sign-in';
import type { PinAddress } from './address';
import { checkPhrase } from './check';
import { createPhrase } from './create';
import { type RecoverOn, recoverPhrase } from './recover';
import { recoverAt } from './recover-call';
import type { RecoveredServer } from './recover-offer';
import { replaceOnServers } from './replace';
import type { PhraseSecret } from './secret';
import type { PhraseServers } from './servers';
import type { PhraseScreens, RandomInt } from './steps';
import type { RecoveryTrust } from './trust';

export interface FlowsOptions {
  readonly screens: PhraseScreens;
  readonly randomInt: RandomInt;
  readonly newSecret: () => PhraseSecret;
  readonly trust: Pick<RecoveryTrust, 'trusted' | 'adoptOwn'>;
  /** The phrase across the joined servers. */
  readonly servers: PhraseServers;
  /** The server service, which pins and saves a server recovered on. */
  readonly serverService: Pick<ServerService, 'registry' | 'recover'>;
  readonly sign: MemberSigner;
  readonly devices: {
    readonly network: ServerNetwork;
    readonly stepUp: Pick<StepUpService, 'authorize' | 'confirmed'>;
  };
  readonly pinAddress: PinAddress;
  readonly announce: (keys: RecoveryKeys | null, proof?: string) => Promise<void>;
  readonly progress: (progress: PhraseProgress) => void;
  /** The server list changed: the main window reloads it. */
  readonly serversChanged: () => void;
}

export function phraseFlows(
  options: FlowsOptions,
): Readonly<Record<PhraseFlow, () => Promise<FlowOutcome>>> {
  const { devices, servers, serverService } = options;
  const replace = { network: devices.network, sign: options.sign, servers };
  const common = { ...options, stepUp: devices.stepUp };
  const replaceOn = (
    current: PhraseSecret,
    next: RecoveryKeys,
    recovered: readonly RecoveredServer[],
  ) =>
    replaceOnServers(
      replace,
      { current, next },
      entriesOf(serverService, recovered),
      devices.stepUp.confirmed(),
    );
  return {
    create: () =>
      createPhrase({
        ...common,
        replaceNow: (current, next, entries, grant) =>
          replaceOnServers(replace, { current, next }, entries, grant),
      }),
    recover: () => recoverPhrase({ ...common, recoverOn: recoverOnServer(options), replaceOn }),
    check: () => checkPhrase(common),
  };
}

/** Recovers on one server through the server service, which pins and saves it. */
function recoverOnServer(options: FlowsOptions): RecoverOn {
  return async (pin, { secret, signOut }) => {
    let snapshot: string | undefined;
    const result = await options.serverService.recover(pin, async (discovered) => {
      const call = { pin, serverKey: discovered.key, secret, signOut };
      const recovered = await recoverAt(options.devices.network, options.sign, call);
      snapshot = recovered.ok ? recovered.value.snapshot : undefined;
      return recovered.ok ? success(recovered.value.session) : recovered;
    });
    if (!result.ok) {
      return result;
    }
    options.serversChanged();
    return success({ name: result.value.server.name, ...(snapshot ? { snapshot } : {}) });
  };
}

function entriesOf(
  service: Pick<ServerService, 'registry'>,
  recovered: readonly RecoveredServer[],
): ServerEntry[] {
  return recovered.flatMap(({ pin }) => {
    const entry = service.registry.get(pin.origin);
    return entry ? [entry] : [];
  });
}
