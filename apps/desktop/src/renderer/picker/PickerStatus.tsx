// The share picker after Go live (ADR 0036): the share starting, with a spinner and
// Cancel, which stops it; or why it did not start, with Choose again, or Close when
// choosing again cannot help. The reason is a code the main process checked, put in the
// picker's own words; the page that started the share supplies no text.

import { type KeyboardEvent, useEffect, useId, useRef } from 'react';

import type { ShareFailure } from '../../shared/share-progress';
import { useI18n } from '../i18n/context';
import { ShareFailedIcon, WorkingIcon } from '../ui/voice-icons';
import { PickerHeader } from './SharePicker';

export type PickerStage =
  | { readonly kind: 'starting' }
  | { readonly kind: 'failed'; readonly reason: ShareFailure };

export interface StatusActions {
  /** Stops the share starting, or closes the picker after a failure. */
  readonly cancel: () => void;
  /** Chooses again; absent where that cannot help, or while the sources are listed. */
  readonly again: (() => void) | undefined;
  /** Whether choosing again is offered at all, even if not right now. */
  readonly offersAgain: boolean;
}

export interface PickerStatusProps {
  readonly stage: PickerStage;
  /** The choice summed up, as the chooser's footer showed it. */
  readonly summary: string;
  readonly actions: StatusActions;
}

export function PickerStatus({ stage, summary, actions }: PickerStatusProps) {
  const reasonId = useId();
  const cancelOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && actions.cancel();
  return (
    <main className="picker" onKeyDown={cancelOnEscape}>
      <PickerHeader close={actions.cancel} />
      {stage.kind === 'starting' ? <Starting /> : <Failed reason={stage.reason} id={reasonId} />}
      <StatusFooter
        summary={summary}
        actions={actions}
        failure={stage.kind === 'failed' ? reasonId : undefined}
      />
    </main>
  );
}

function Starting() {
  const { t } = useI18n();
  return (
    <section className="picker__status" aria-busy="true">
      <span className="picker__status-mark">
        <WorkingIcon />
      </span>
      <h2 className="picker__status-title">{t('voice.picker.starting')}</h2>
      <p className="picker__status-text">{t('voice.picker.startingHint')}</p>
    </section>
  );
}

/** Why the share did not start, announced as it appears. */
function Failed({ reason, id }: { reason: ShareFailure; id: string }) {
  const { t } = useI18n();
  return (
    <section className="picker__status picker__status--failed" role="alert">
      <span className="picker__status-mark">
        <ShareFailedIcon />
      </span>
      <h2 className="picker__status-title">{t('voice.picker.failed')}</h2>
      <p className="picker__status-text" id={id}>
        {t(`voice.picker.reasons.${reason}`)}
      </p>
    </section>
  );
}

interface StatusFooterProps {
  readonly summary: string;
  readonly actions: StatusActions;
  /** After a failure, the id of its reason, which the next control is described by. */
  readonly failure: string | undefined;
}

/**
 * The choice summed up, and the controls: Cancel while starting; Cancel and Choose again,
 * or Close, after a failure. The control that follows a change takes the focus, so the
 * keyboard is never left on a button that went away.
 */
function StatusFooter({ summary, actions, failure }: StatusFooterProps) {
  const { t } = useI18n();
  const failed = failure !== undefined;
  const { next, cancel } = useFocusAfterChange(failed);
  const retry = failed && actions.offersAgain;
  return (
    <footer className="picker__footer">
      <p className="picker__summary">{summary}</p>
      <div className="button-row">
        {(!failed || retry) && (
          <button
            ref={cancel}
            type="button"
            className="button button--quiet"
            onClick={actions.cancel}
          >
            {t('voice.picker.cancel')}
          </button>
        )}
        {failed && (
          <button
            ref={next}
            type="button"
            className="button button--primary"
            aria-describedby={failure}
            disabled={retry && !actions.again}
            onClick={retry ? actions.again : actions.cancel}
          >
            {t(retry ? 'voice.picker.again' : 'voice.picker.close')}
          </button>
        )}
      </div>
    </footer>
  );
}

/** Focuses Cancel while starting, and the control after a failure once it shows. */
function useFocusAfterChange(failed: boolean) {
  const next = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (failed ? next : cancel).current?.focus();
  }, [failed]);
  return { next, cancel };
}
