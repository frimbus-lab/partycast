// The share picker (main/capture.ts, ADR 0019): a window of the main process's own, in
// three columns: the window or screen to share, the sound to share with it, and the
// stream quality; a footer sums the choice up beside Cancel and Go live. Nothing is
// shared until the person chooses a source and goes live, no sooner than half a second
// after the picker shows; Escape, Close or closing the window share nothing.

import { type KeyboardEvent, useEffect, useState } from 'react';

import type { ShareAudio } from '../../shared/app-audio';
import {
  type CaptureKind,
  type PickerChoice,
  type PickerRequest,
  type ShareQuality,
  soundsFor,
} from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { CloseIcon } from '../ui/icons';
import { Tooltip } from '../ui/Tooltip';
import { ScreenShareIcon } from '../ui/voice-icons';
import { AudioChooser } from './AudioChooser';
import { firstKind, firstSource, summary } from './choices';
import { QualityChooser } from './QualityChooser';
import { SourceChooser } from './SourceChooser';

/** What the picker's chooser shows of the main process's request. */
export type PickerShown = Pick<PickerRequest, 'sources' | 'audio' | 'appAudio' | 'quality'>;

export interface SharePickerProps {
  readonly request: PickerShown;
  readonly choose: (choice: PickerChoice | null) => void;
}

/** How long the picker takes no choice after it shows, so a stray double click cannot share. */
export const ARM_DELAY_MS = 500;

export function SharePicker({ request, choose }: SharePickerProps) {
  const { t } = useI18n();
  const armed = useArmed();
  const state = usePickerState(request);
  const share = () =>
    armed &&
    state.chosen &&
    choose({ sourceId: state.chosen, audio: state.audio, quality: state.quality });
  const cancelOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && choose(null);
  const source = request.sources.find((candidate) => candidate.id === state.chosen);
  return (
    <main className="picker" onKeyDown={cancelOnEscape}>
      <PickerHeader close={() => choose(null)} />
      <div className="picker__columns">
        <SourceChooser sources={request.sources} choice={{ ...state, share }} />
        <AudioChooser
          choice={{
            offered: request,
            source,
            sounds: state.sounds,
            checked: state.audio,
            change: state.setAudio,
          }}
        />
        <QualityChooser choice={{ quality: state.quality, change: state.setQuality }} />
      </div>
      <PickerFooter
        summary={summary(t, source, state.quality)}
        actions={{ share: armed && state.chosen ? share : undefined, cancel: () => choose(null) }}
      />
    </main>
  );
}

/**
 * The source, its kind's tab, the sound and the quality chosen so far: at first the first
 * window, or screen, its best sound (the window's own, else the computer's, else none),
 * and the last quality. The source counts only while its tab shows; a sound chosen that
 * the source cannot have gives way to its best.
 */
function usePickerState(request: SharePickerProps['request']) {
  const [kind, showKind] = useState<CaptureKind>(() => firstKind(request.sources));
  const [picked, choose] = useState(() => firstSource(request.sources)?.id);
  // A source picked on another tab waits there: only what the tab shows can go live.
  const chosen = request.sources.some((source) => source.id === picked && source.kind === kind)
    ? picked
    : undefined;
  const [asked, setAudio] = useState<ShareAudio>();
  const sounds = soundsFor(kind, request);
  const audio = asked && sounds.includes(asked) ? asked : (sounds[0] ?? 'none');
  const [quality, setQuality] = useState<ShareQuality>(request.quality);
  return { kind, showKind, chosen, choose, sounds, audio, setAudio, quality, setQuality };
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

/** The picker's title, and Close, which shares nothing or stops the share starting. */
export function PickerHeader({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <header className="picker__header">
      <div>
        <h1 className="picker__title">{t('voice.picker.title')}</h1>
        <p className="picker__subtitle">{t('voice.picker.subtitle')}</p>
      </div>
      <Tooltip content={t('voice.picker.close')}>
        <button
          type="button"
          className="icon-button"
          aria-label={t('voice.picker.close')}
          onClick={close}
        >
          <CloseIcon />
        </button>
      </Tooltip>
    </header>
  );
}

interface FooterActions {
  /** Goes live, once a source is chosen and the picker is armed. */
  readonly share: (() => void) | undefined;
  readonly cancel: () => void;
}

/** The choice summed up, Cancel, and Go live. */
function PickerFooter({ summary: text, actions }: { summary: string; actions: FooterActions }) {
  const { t } = useI18n();
  return (
    <footer className="picker__footer">
      <p className="picker__summary" aria-live="polite">
        {text}
      </p>
      <div className="button-row">
        <button type="button" className="button button--quiet" onClick={actions.cancel}>
          {t('voice.picker.cancel')}
        </button>
        <button
          type="button"
          className="button button--primary picker__share"
          disabled={!actions.share}
          onClick={actions.share}
        >
          <ScreenShareIcon />
          {t('voice.picker.share')}
        </button>
      </div>
    </footer>
  );
}
