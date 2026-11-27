// The share picker (main/capture.ts): the screens and windows that can be shared, and
// the computer's audio where it can be, in a window of the main process's own. Nothing is
// shared until the person chooses a source and presses Share, no sooner than half a
// second after the picker shows; Escape or closing the window shares nothing.

import { type KeyboardEvent, useEffect, useId, useState } from 'react';

import type { CaptureKind, CaptureSource, PickerChoice, PickerRequest } from '../../shared/capture';
import { useI18n } from '../i18n/context';

export interface SharePickerProps {
  readonly request: Pick<PickerRequest, 'sources' | 'audio'>;
  readonly choose: (choice: PickerChoice | null) => void;
}

const KINDS: readonly CaptureKind[] = ['screen', 'window'];

/** How long the picker takes no choice after it shows, so a stray double click cannot share. */
export const ARM_DELAY_MS = 500;

export function SharePicker({ request, choose }: SharePickerProps) {
  const { t } = useI18n();
  const armed = useArmed();
  const [chosen, setChosen] = useState<string>();
  const [audio, setAudio] = useState(false);
  const share = () => armed && chosen && choose({ sourceId: chosen, audio });
  const cancelOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && choose(null);
  return (
    <main className="picker" onKeyDown={cancelOnEscape}>
      <h1 className="picker__title">{t('voice.picker.title')}</h1>
      <div className="picker__sources">
        {KINDS.map((kind) => (
          <SourceGroup
            key={kind}
            kind={kind}
            sources={request.sources.filter((source) => source.kind === kind)}
            choice={{ chosen, choose: setChosen, share }}
          />
        ))}
      </div>
      <AudioChoice audio={request.audio} checked={audio} change={setAudio} />
      <PickerButtons share={armed && chosen ? share : undefined} cancel={() => choose(null)} />
    </main>
  );
}

/** Whether `ARM_DELAY_MS` has passed since the picker showed. */
function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return armed;
}

/** Cancel, and Share once a source is chosen. */
function PickerButtons({ share, cancel }: { share: (() => void) | undefined; cancel: () => void }) {
  const { t } = useI18n();
  return (
    <div className="button-row picker__buttons">
      <button type="button" className="button button--quiet" onClick={cancel}>
        {t('voice.picker.cancel')}
      </button>
      <button type="button" className="button button--primary" disabled={!share} onClick={share}>
        {t('voice.picker.share')}
      </button>
    </div>
  );
}

interface GroupChoice {
  readonly chosen: string | undefined;
  readonly choose: (id: string) => void;
  /** Shares the chosen source at once, on a double click. */
  readonly share: () => void;
}

/** The screens, or the windows, as pictures to choose from. */
function SourceGroup(props: { kind: CaptureKind; sources: CaptureSource[]; choice: GroupChoice }) {
  const { t } = useI18n();
  const titleId = useId();
  const { kind, sources, choice } = props;
  if (sources.length === 0) {
    return null;
  }
  return (
    <section className="picker__group" aria-labelledby={titleId}>
      <h2 id={titleId} className="section-title">
        {t(kind === 'screen' ? 'voice.picker.screens' : 'voice.picker.windows')}
      </h2>
      <div className="picker__grid" role="radiogroup" aria-labelledby={titleId}>
        {sources.map((source) => (
          <SourceOption key={source.id} source={source} choice={choice} />
        ))}
      </div>
    </section>
  );
}

/** A screen or window: its picture and name, chosen like a radio button. */
function SourceOption({ source, choice }: { source: CaptureSource; choice: GroupChoice }) {
  return (
    <label className="picker__source" onDoubleClick={choice.share}>
      <input
        type="radio"
        name="source"
        className="visually-hidden"
        checked={choice.chosen === source.id}
        onChange={() => choice.choose(source.id)}
      />
      <span className="picker__thumbnail">
        {source.thumbnail ? <img src={source.thumbnail} alt="" /> : null}
      </span>
      <span className="picker__name">{source.name}</span>
    </label>
  );
}

/** Sharing the computer's audio, or why it cannot be shared. */
function AudioChoice(props: {
  audio: PickerRequest['audio'];
  checked: boolean;
  change: (checked: boolean) => void;
}) {
  const { t } = useI18n();
  if (props.audio === 'notAllowed' || props.audio === 'unsupported') {
    const why = props.audio === 'notAllowed' ? 'audioNotAllowed' : 'audioUnsupported';
    return <p className="field-hint picker__audio">{t(`voice.picker.${why}`)}</p>;
  }
  return (
    <label className="user-settings__choice picker__audio">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.change(event.target.checked)}
      />
      <span>
        {t('voice.picker.audio')}
        <span className="field-hint">{t('voice.picker.audioHint')}</span>
      </span>
    </label>
  );
}
