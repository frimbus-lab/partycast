// From a recovery link to the member's community (ADR 0034): the community the link points
// to, named from its discovery and checked against the link's fingerprint; what will
// happen; a name for this device; then, once redeemed, the member it recovered. The
// member is named only after redeeming: nothing tells a client whom a code is for before
// (chat.md §12, joining §1).

import { useEffect } from 'react';

import type { ServerSession } from '../../shared/servers';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { JoinChoices } from '../profile/custom';
import { Button } from '../ui/buttons';
import { RecoverForm } from './RecoverForm';
import { RecoveredPanel, RefusedPanel } from './RecoverPanels';
import { refusal } from './recover-text';
import { useRecovery } from './useRecovery';

export interface RecoverEvents {
  /** Recovered: open the community, as after joining. */
  joined(session: ServerSession, choices: JoinChoices): void;
  /** Leave the screen for the first server, or the add screen. */
  leave(): void;
  /** Paste another link. */
  addServer(): void;
  /** A server was left; the list changed. */
  refresh(): Promise<void>;
}

export interface RecoverFlowProps {
  /** The link's handle in the main process; `null` for a pasted link that did not parse. */
  readonly handle: string | null;
  readonly on: RecoverEvents;
}

export function RecoverFlow({ handle, on }: RecoverFlowProps) {
  const { t } = useI18n();
  const { bridge, pendingWork } = useServices();
  // A recovery under way is work a restart to update would lose.
  useEffect(() => pendingWork.hold(), [pendingWork]);
  const recovery = useRecovery(handle);
  const discarding = (then: () => void) => () => {
    if (handle !== null) {
      bridge.recovery.discard(handle).catch(() => undefined);
    }
    then();
  };
  const actions: StepActions = {
    another: discarding(on.addServer),
    left: () => on.refresh().then(recovery.recheck),
  };
  return (
    <div className="stage">
      <div className="stage__content">
        <Step handle={handle} recovery={recovery} on={{ ...on, ...actions }} />
        {recovery.state.phase === 'done' ? null : (
          <Button variant="quiet" onClick={discarding(on.leave)}>
            {t('join.notNow')}
          </Button>
        )}
      </div>
    </div>
  );
}

interface StepActions {
  /** Forget this link and paste another. */
  another(): void;
  /** Another membership on the server was left: check the link again. */
  left(): Promise<void>;
}

interface StepProps {
  readonly handle: string | null;
  readonly recovery: ReturnType<typeof useRecovery>;
  readonly on: RecoverEvents & StepActions;
}

/** What the screen shows for the link's state. */
function Step({ handle, recovery: { state, setState, recheck }, on }: StepProps) {
  const { t } = useI18n();
  switch (state.phase) {
    case 'checking':
      return <Checking />;
    case 'failed':
      return <RefusedPanel refusal={refusal(t, state.failure)} on={{ ...on, retry: recheck }} />;
    case 'refused':
      return (
        <RefusedPanel
          refusal={refusal(t, state.failure, state.preview)}
          preview={state.preview}
          on={{ ...on, retry: recheck }}
        />
      );
    case 'done':
      return <RecoveredPanel recovered={state.recovered} open={on.joined} />;
    default:
      return handle === null ? null : (
        <RecoverForm
          handle={handle}
          preview={state.preview}
          on={{
            recovered: (recovered) => setState({ ...state, phase: 'done', recovered }),
            refused: (failure) => setState({ ...state, phase: 'refused', failure }),
          }}
        />
      );
  }
}

function Checking() {
  const { t } = useI18n();
  return (
    <p className="note" role="status">
      {t('recover.checking')}
    </p>
  );
}
