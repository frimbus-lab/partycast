// The recovery phrase as the main window may ask for it (ADR 0033): start a flow in the
// secure window, one at a time; remove the phrase, trust or decline a sibling's change,
// approve or cancel a pending change, each after a native confirmation; and read typed
// states and suggestions. Nothing returned carries a word, a key, a commitment or a
// snapshot.

import type {
  ChangeOutcome,
  FlowOutcome,
  PhraseFlow,
  PhraseNudge,
  PhraseProgress,
  PhraseStatus,
} from '../../shared/recovery-phrase';
import type { DeviceDirectory } from '../devices/directory';
import type { RecoveryKeys } from '../devices/directory-file';
import type { StepUpService } from '../devices/step-up';
import type { ServerEntry } from '../servers/registry';
import type { PhraseNudges } from './nudges';
import type { PhraseServers } from './servers';
import type { ServerStates } from './states';
import type { PhraseScreens } from './steps';
import type { PhraseQuestion } from './text';
import { type RecoveryTrust, TRUST_WAIT_S } from './trust';

export interface PhraseServicePorts {
  readonly screens: Pick<PhraseScreens, 'focus' | 'close'>;
  readonly flows: Readonly<Record<PhraseFlow, () => Promise<FlowOutcome>>>;
  readonly trust: Pick<
    RecoveryTrust,
    'trusted' | 'pending' | 'settle' | 'confirm' | 'decline' | 'adoptOwn'
  >;
  readonly servers: Pick<PhraseServers, 'joined' | 'commitAll' | 'approveAll' | 'cancelAll'>;
  readonly states: Pick<
    ServerStates,
    'list' | 'refresh' | 'roles' | 'approvable' | 'waiting' | 'forget'
  >;
  readonly nudges: Pick<PhraseNudges, 'current' | 'dismiss'>;
  readonly directory: Pick<DeviceDirectory, 'find' | 'current'>;
  readonly stepUp: Pick<StepUpService, 'authorize'>;
  readonly confirm: (question: PhraseQuestion) => Promise<boolean>;
  readonly announce: (keys: RecoveryKeys | null, proof?: string) => Promise<void>;
  /** Unix seconds. */
  readonly now: () => number;
  readonly changed: () => void;
  readonly progress: (progress: PhraseProgress) => void;
}

export class RecoveryPhraseService {
  private running: PhraseFlow | undefined;

  constructor(private readonly ports: PhraseServicePorts) {}

  async status(): Promise<PhraseStatus> {
    const { trust, states, nudges, directory } = this.ports;
    await trust.settle();
    const entries = this.ports.servers.joined();
    const servers = await states.list(entries);
    const pending = trust.pending;
    const hasPhrase = trust.trusted !== null || pending !== null;
    const facts = { hasPhrase, servers: entries.length, siblings: directory.current.length };
    const nudge = nudges.current({ ...facts, roles: states.roles(), now: this.ports.now() });
    const pendingChange = pending && {
      device: directory.find(pending.from)?.label ?? null,
      removal: pending.keys === null,
      arrivedAt: pending.arrivedAt,
      trustedAt: pending.arrivedAt + TRUST_WAIT_S,
    };
    return { kept: trust.trusted !== null, pendingChange, servers, nudge };
  }

  /** Runs `flow` in the secure window, unless one runs already, which comes to the front. */
  async run(flow: PhraseFlow): Promise<FlowOutcome> {
    if (this.running) {
      this.ports.screens.focus();
      return 'busy';
    }
    this.running = flow;
    this.ports.progress({ flow, stage: 'open' });
    try {
      return await this.ports.flows[flow]();
    } finally {
      this.ports.screens.close();
      this.running = undefined;
      this.ports.states.forget();
      this.ports.progress({ flow, stage: 'closed' });
      this.ports.changed();
    }
  }

  /** Removes the phrase: each server waits seven days; this device trusts none from now. */
  async remove(): Promise<ChangeOutcome> {
    if (this.ports.trust.trusted === null) {
      return 'nothing';
    }
    const entries = this.ports.servers.joined();
    const grant = await this.ask({ kind: 'remove', servers: names(entries) });
    if (!grant) {
      return 'cancelled';
    }
    await this.ports.servers.commitAll(null, grant, entries);
    await this.ports.trust.adoptOwn(null);
    await this.ports.announce(null);
    return this.done();
  }

  /** Trusts the pending change once the person confirms, approving it where it waits. */
  async confirmChange(): Promise<ChangeOutcome> {
    await this.ports.trust.settle();
    const pending = this.ports.trust.pending;
    if (!pending) {
      return 'nothing';
    }
    const origins = pending.keys ? await this.approvable() : new Set<string>();
    const device = this.ports.directory.find(pending.from)?.label ?? null;
    const approve = this.names(origins);
    const grant = await this.ask({ kind: 'trustChange', device, removal: !pending.keys, approve });
    const trusted = grant ? await this.ports.trust.confirm() : undefined;
    if (!(grant && trusted)) {
      return grant ? 'nothing' : 'cancelled';
    }
    if (trusted.keys && origins.size > 0) {
      await this.ports.servers.approveAll(trusted.keys, grant, origins);
    }
    return this.done();
  }

  async declineChange(): Promise<ChangeOutcome> {
    return (await this.ports.trust.decline()) ? this.done() : 'nothing';
  }

  /** Approves a first phrase another device asked for, if it is the one this device trusts. */
  async approve(): Promise<ChangeOutcome> {
    const keys = this.ports.trust.trusted;
    const origins = keys ? await this.approvable() : new Set<string>();
    if (!keys || origins.size === 0) {
      return 'nothing';
    }
    const grant = await this.ask({ kind: 'approve', servers: this.names(origins) });
    if (!grant) {
      return 'cancelled';
    }
    await this.ports.servers.approveAll(keys, grant, origins);
    return this.done();
  }

  async cancelPending(): Promise<ChangeOutcome> {
    await this.ports.states.list(this.ports.servers.joined());
    const origins = this.ports.states.waiting();
    if (origins.size === 0) {
      return 'nothing';
    }
    if (!(await this.ports.confirm({ kind: 'cancel', servers: this.names(origins) }))) {
      return 'cancelled';
    }
    await this.ports.servers.cancelAll(origins);
    return this.done();
  }

  async dismissNudge(nudge: PhraseNudge): Promise<void> {
    await this.ports.nudges.dismiss(nudge);
    this.ports.changed();
  }

  /** A connection heard `recoveryUpdated` from `origin`. */
  async updated(origin: string): Promise<void> {
    const entry = this.ports.servers.joined().find((joined) => joined.origin === origin);
    if (entry) {
      await this.ports.states.refresh(entry);
      this.ports.changed();
    }
  }

  private ask(question: PhraseQuestion) {
    return this.ports.stepUp.authorize({ action: 'recoveryPhrase', question });
  }

  private async approvable(): Promise<Set<string>> {
    this.ports.states.forget();
    await this.ports.states.list(this.ports.servers.joined());
    return this.ports.states.approvable();
  }

  private names(origins: ReadonlySet<string>): string[] {
    return names(this.ports.servers.joined().filter((entry) => origins.has(entry.origin)));
  }

  private done(): ChangeOutcome {
    this.ports.states.forget();
    this.ports.changed();
    return 'done';
  }
}

function names(entries: readonly ServerEntry[]): string[] {
  return entries.map((entry) => entry.name);
}
