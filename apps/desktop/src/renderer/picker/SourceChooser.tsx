// The left column of the share picker: windows or screens, as tabs with how many of each,
// over a grid of pictures to choose one from, like radio buttons. Games are windows here:
// Electron names a window and its application's icon, not its process, so nothing tells
// a game apart reliably (ADR 0019).

import { type KeyboardEvent, useId, useRef } from 'react';

import type { CaptureKind, CaptureSource } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { MonitorIcon, WindowIcon } from '../ui/voice-icons';
import { KINDS } from './choices';

export interface SourceChoice {
  readonly kind: CaptureKind;
  readonly showKind: (kind: CaptureKind) => void;
  readonly chosen: string | undefined;
  readonly choose: (id: string) => void;
  /** Shares the chosen source at once, on a double click. */
  readonly share: () => void;
}

const TAB_LABEL = { window: 'voice.picker.windows', screen: 'voice.picker.screens' } as const;

export function SourceChooser(props: { sources: readonly CaptureSource[]; choice: SourceChoice }) {
  const { t } = useI18n();
  const titleId = useId();
  const panelId = useId();
  const { sources, choice } = props;
  const shown = sources.filter((source) => source.kind === choice.kind);
  return (
    <section className="picker__column picker__column--sources" aria-labelledby={titleId}>
      <h2 id={titleId} className="picker__heading">
        {t('voice.picker.source')}
      </h2>
      <p className="picker__hint">{t('voice.picker.sourceHint')}</p>
      <KindTabs sources={sources} choice={choice} panelId={panelId} />
      <div
        id={panelId}
        className="picker__panel"
        role="tabpanel"
        aria-label={t(TAB_LABEL[choice.kind])}
      >
        {shown.length === 0 ? (
          <p className="picker__hint">{t('voice.picker.none')}</p>
        ) : (
          <div className="picker__grid" role="radiogroup" aria-label={t(TAB_LABEL[choice.kind])}>
            {shown.map((source) => (
              <SourceOption key={source.id} source={source} choice={choice} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** Windows and Screens, with their counts; the arrow keys move between them. */
function KindTabs(props: {
  sources: readonly CaptureSource[];
  choice: SourceChoice;
  panelId: string;
}) {
  const { t } = useI18n();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const { choice } = props;
  const move = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = KINDS[(index + step + KINDS.length) % KINDS.length];
    if (step !== 0 && next) {
      event.preventDefault();
      choice.showKind(next);
      tabs.current[KINDS.indexOf(next)]?.focus();
    }
  };
  return (
    <div className="picker__tabs" role="tablist" aria-label={t('voice.picker.kinds')}>
      {KINDS.map((kind, index) => (
        <button
          key={kind}
          ref={(element) => {
            tabs.current[index] = element;
          }}
          type="button"
          role="tab"
          className="picker__tab"
          aria-selected={choice.kind === kind}
          aria-controls={props.panelId}
          tabIndex={choice.kind === kind ? 0 : -1}
          onClick={() => choice.showKind(kind)}
          onKeyDown={(event) => move(event, index)}
        >
          {kind === 'window' ? <WindowIcon /> : <MonitorIcon />}
          {t(TAB_LABEL[kind])}
          <span className="picker__count">
            {props.sources.filter((s) => s.kind === kind).length}
          </span>
        </button>
      ))}
    </div>
  );
}

/** A screen or window: its picture, its application's icon and its name, chosen like a radio. */
function SourceOption({ source, choice }: { source: CaptureSource; choice: SourceChoice }) {
  return (
    <label className="picker__source" onDoubleClick={choice.share}>
      <input
        type="radio"
        name="source"
        className="picker__radio"
        checked={choice.chosen === source.id}
        onChange={() => choice.choose(source.id)}
      />
      <span className="picker__thumbnail">
        {source.thumbnail ? <img src={source.thumbnail} alt="" /> : null}
      </span>
      <span className="picker__name">
        {source.icon ? <img className="picker__icon" src={source.icon} alt="" /> : null}
        <span>{source.name}</span>
      </span>
    </label>
  );
}
