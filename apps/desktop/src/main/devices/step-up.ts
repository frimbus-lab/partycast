// Step-up proofs (identity §12, ADR 0029): the one place the main process signs one. The
// person confirms the action in a native dialog that names it, the device and the
// servers in plain words; only then does `authorize` hand back a grant, which, for each
// server, requests a fresh challenge, verifies the server's proof over it, and signs the
// step-up message with that server's member key. The grant lives in the main process:
// the renderer may ask for an action, but never receives a proof, nor causes a signature
// without the dialog. Declining is an ordinary outcome: `authorize` resolves `null`.
//
// One dialog covers one action on every server it names, rather than one per server, and
// the challenges are requested after the person answers, so none expires while they read.
// A revocation the person confirmed and the queue still has to deliver is signed again
// on each retry with `confirmed()`, without asking again (ADR 0031).

import type { AuthContext, StepUp } from '@partycast/identity';

import type { Result } from '../../shared/servers';
import type { PhraseQuestion } from '../phrase/text';
import type { ServerNetwork } from '../servers/network';
import { success } from '../servers/result';
import { challenge, type Pin } from '../servers/sign-in';

/** What the person is asked to confirm: the action, the device and the servers. */
export type StepUpQuestion =
  | {
      readonly action: 'revokeDevice';
      /** The device's name as the list shows it; `null` when it has none. */
      readonly device: string | null;
      /** Whether it is the device in use: "Sign out this device". */
      readonly current: boolean;
      /** The communities' names. */
      readonly servers: readonly string[];
    }
  | {
      readonly action: 'renameDevice';
      readonly device: string | null;
      readonly current: boolean;
      readonly servers: readonly string[];
      /** The new name. */
      readonly label: string;
    }
  | {
      /** Linking: a device invitation on each server, for the device being linked. */
      readonly action: 'deviceInvitation';
      /** The new device's name, as it sent it over the pairing; `null` when it has none. */
      readonly device: string | null;
      readonly servers: readonly string[];
    }
  | {
      /**
       * A server this device just joined: a device invitation there for each sibling,
       * sent to it sealed, so it joins too (ADR 0032).
       */
      readonly action: 'shareServer';
      /** The community's name. */
      readonly server: string;
      /** The siblings' names; `null` for one without. */
      readonly devices: readonly (string | null)[];
    }
  | {
      /** The recovery phrase: registering, removing or approving it (ADR 0033). */
      readonly action: 'recoveryPhrase';
      readonly question: PhraseQuestion;
    };

/** Asks the person in a native dialog; resolves whether they confirmed. */
export type ConfirmStepUp = (question: StepUpQuestion) => Promise<boolean>;

/** Signs a step-up message with the member key for `context.server`; see `DeviceIdentity`. */
export type StepUpSigner = (context: AuthContext, stepUp: StepUp) => string;

/** The server to prove to: its pin and its key, which signs its challenges. */
export interface ProofTarget extends Pin {
  readonly serverKey: string;
}

/** Proofs for an action the person confirmed. */
export interface StepUpGrant {
  /** A `PartyCast-Proof` value for `stepUp` on `target`, over a fresh challenge. */
  proof(target: ProofTarget, stepUp: StepUp): Promise<Result<string>>;
}

export interface StepUpOptions {
  readonly network: ServerNetwork;
  readonly confirm: ConfirmStepUp;
  readonly sign: StepUpSigner;
}

export class StepUpService {
  constructor(private readonly options: StepUpOptions) {}

  /** Asks the person; a grant once they confirm, `null` when they decline. */
  async authorize(question: StepUpQuestion): Promise<StepUpGrant | null> {
    return (await this.options.confirm(question)) ? this.confirmed() : null;
  }

  /**
   * A grant for an action the person has already confirmed: only for revocations kept in
   * the queue, which the person confirmed when they were first tried.
   */
  confirmed(): StepUpGrant {
    return { proof: (target, stepUp) => this.prove(target, stepUp) };
  }

  private async prove(target: ProofTarget, stepUp: StepUp): Promise<Result<string>> {
    const context = await challenge(this.options.network, target, target.serverKey);
    return context.ok ? success(this.options.sign(context.value, stepUp)) : context;
  }
}
