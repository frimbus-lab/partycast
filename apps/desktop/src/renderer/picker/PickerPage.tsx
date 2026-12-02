// The share picker window's page as it goes (ADR 0036): choosing; after Go live, the
// share starting; then, if it failed, why, until the person chooses again (the sources
// listed anew, a fresh choice) or closes it. Live closes the window from the main
// process. A polite live region announces the share starting; a failure announces itself.

import { useEffect, useState } from 'react';

import type { PickerApi, PickerChoice } from '../../shared/capture';
import { canChooseAgain, type PickerProgress } from '../../shared/share-progress';
import { useI18n } from '../i18n/context';
import { summary } from './choices';
import { type PickerStage, PickerStatus } from './PickerStatus';
import { type PickerShown, SharePicker } from './SharePicker';

export interface PickerPageProps {
  readonly request: PickerShown;
  readonly bridge: Pick<PickerApi, 'choose' | 'again' | 'onProgress'>;
}

type Stage = { readonly kind: 'choosing' } | PickerStage;

export function PickerPage({ request, bridge }: PickerPageProps) {
  const { t } = useI18n();
  const flow = usePickerFlow(request, bridge);
  const { stage } = flow;
  // The live region comes first: after the full-height picker it would overflow the window.
  return (
    <>
      <p className="visually-hidden" role="status">
        {stage.kind === 'starting' ? t('voice.picker.starting') : ''}
      </p>
      {stage.kind === 'choosing' ? (
        <SharePicker key={flow.round} request={flow.request} choose={flow.choose} />
      ) : (
        <PickerStatus stage={stage} summary={flow.summary} actions={flow.actions} />
      )}
    </>
  );
}

/** Where the page is, and what its controls do. */
function usePickerFlow(first: PickerShown, bridge: PickerPageProps['bridge']) {
  const { t } = useI18n();
  const [request, setRequest] = useState(first);
  // Each fresh choice starts over: the chooser takes no choice for its first moment again.
  const [round, setRound] = useState(0);
  const [stage, setStage] = useState<Stage>({ kind: 'choosing' });
  const [chosen, setChosen] = useState('');
  useEffect(
    () => bridge.onProgress((progress) => setStage((now) => after(now, progress))),
    [bridge],
  );
  const choose = (choice: PickerChoice | null) => {
    if (choice) {
      const source = request.sources.find((candidate) => candidate.id === choice.sourceId);
      setChosen(summary(t, source, choice.quality));
      setStage({ kind: 'starting' });
    }
    bridge.choose(choice).catch((error: unknown) => console.error('Could not answer', error));
  };
  const again = useChooseAgain(bridge, (next) => {
    setRequest(next);
    setRound((count) => count + 1);
    setStage({ kind: 'choosing' });
  });
  const offersAgain = stage.kind === 'failed' && canChooseAgain(stage.reason);
  const actions = { cancel: () => choose(null), again, offersAgain };
  return { request, round, stage, summary: chosen, choose, actions };
}

/**
 * Choosing again: asks the main process for the sources anew and shows them; undefined
 * while it lists them, so a second press waits.
 */
function useChooseAgain(bridge: PickerPageProps['bridge'], show: (request: PickerShown) => void) {
  const [listing, setListing] = useState(false);
  if (listing) {
    return undefined;
  }
  return () => {
    setListing(true);
    bridge
      .again()
      .then((next) => next && show(next))
      .catch((error: unknown) => console.error('Could not choose again', error))
      .finally(() => setListing(false));
  };
}

/** The stage after the main process's word: only a share starting can fail. */
function after(stage: Stage, progress: PickerProgress): Stage {
  return progress.state === 'failed' && stage.kind === 'starting'
    ? { kind: 'failed', reason: progress.reason }
    : stage;
}
