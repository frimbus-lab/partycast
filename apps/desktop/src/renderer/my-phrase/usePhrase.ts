// The recovery phrase as the main window follows it (ADR 0033): its status, kept up to
// date with `onChange`; what the secure window is doing, from `onProgress`; and running
// one action at a time, with its typed outcome.

import { useEffect, useState } from 'react';

import type {
  ChangeOutcome,
  FlowOutcome,
  PhraseProgress,
  PhraseStatus,
  RecoveryPhraseApi,
} from '../../shared/recovery-phrase';
import { useServices } from '../app/services';
import { useRunning } from '../app/useRequest';

export function usePhraseStatus(): PhraseStatus | null {
  const { bridge } = useServices();
  const [status, setStatus] = useState<PhraseStatus | null>(null);
  useEffect(() => {
    const load = () => {
      bridge.recoveryPhrase.status().then(setStatus, (error: unknown) => {
        console.error('Could not read the recovery phrase status', error);
      });
    };
    load();
    return bridge.recoveryPhrase.onChange(load);
  }, [bridge]);
  return status;
}

/** Whether the secure window is open, and the last per-server results it reported. */
export interface ProgressView {
  readonly open: boolean;
  readonly result: Exclude<PhraseProgress, { stage: 'open' | 'closed' }> | null;
}

export function usePhraseProgress(): ProgressView {
  const { bridge } = useServices();
  const [view, setView] = useState<ProgressView>({ open: false, result: null });
  useEffect(
    () =>
      bridge.recoveryPhrase.onProgress((progress) => setView((before) => next(before, progress))),
    [bridge],
  );
  return view;
}

function next(before: ProgressView, progress: PhraseProgress): ProgressView {
  switch (progress.stage) {
    case 'open':
      return { open: true, result: null };
    case 'closed':
      return { ...before, open: false };
    default:
      return { ...before, result: progress };
  }
}

export type PhraseAction =
  | 'create'
  | 'replace'
  | 'check'
  | 'recover'
  | 'remove'
  | 'confirmChange'
  | 'declineChange'
  | 'approve'
  | 'cancelPending';

/** What an action came to; `failed` when the call itself failed. */
export type ActionOutcome = FlowOutcome | ChangeOutcome | 'failed';

export interface Said {
  readonly action: PhraseAction;
  readonly outcome: ActionOutcome;
}

/** Replacing is making a new phrase where one exists: the secure window says how. */
const call = (api: RecoveryPhraseApi, action: PhraseAction) =>
  action === 'replace' ? api.create() : api[action]();

/** Runs one action at a time; `done` hears each that ran to the end. */
export function usePhraseAction(done?: (action: PhraseAction) => void) {
  const { bridge } = useServices();
  const [said, setSaid] = useState<Said>();
  const work = useRunning<PhraseAction>();
  const run = (action: PhraseAction) => {
    setSaid(undefined);
    const heard = (outcome: ActionOutcome) => {
      setSaid({ action, outcome });
      if (outcome === 'done') {
        done?.(action);
      }
    };
    void work.run(
      action,
      () => call(bridge.recoveryPhrase, action),
      heard,
      (error) => {
        console.error('Could not change the recovery phrase', error);
        setSaid({ action, outcome: 'failed' });
      },
    );
  };
  return { said, running: work.running ?? null, run };
}
