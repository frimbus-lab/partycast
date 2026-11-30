// The left column of the share picker: windows or screens, as tabs with how many of each,
// over a grid of pictures to choose one from, like radio buttons. Games are windows here:
// Electron names a window and its application's icon, not its process, so nothing tells
// a game apart reliably (ADR 0019).

import { type KeyboardEvent, useId, useRef } from 'react';

import type { CaptureKind, CaptureSource } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { MonitorIcon, WindowIcon } from '../ui/voice-icons';
import { Column } from './Column';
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
  const panelId = useId();
  const { sources, choice } = props;
  return (
    <Column text={{ title: t('voice.picker.source'), hint: t('voice.picker.sourceHint') }} wide>
      {() => (
        <>
          <KindTabs sources={sources} choice={choice} panelId={panelId} />
          <SourcePanel sources={sources} choice={choice} panelId={panelId} />
        </>
      )}
    </Column>
  );
}

interface TabsProps {
  readonly sources: readonly CaptureSource[];
  readonly choice: SourceChoice;
  readonly panelId: string;
}

/** The sources of the kind shown, as pictures to choose one from. */
function SourcePanel({ sources, choice, panelId }: TabsProps) {
  const { t } = useI18n();
  const shown = sources.filter((source) => source.kind === choice.kind);
  const label = t(TAB_LABEL[choice.kind]);
  return (
    <div id={panelId} className="picker__panel" role="tabpanel" aria-label={label}>
      {shown.length === 0 ? (
        <p className="picker__hint">{t('voice.picker.none')}</p>
      ) : (
        <div className="picker__grid" role="radiogroup" aria-label={label}>
          {shown.map((source) => (
            <SourceOption key={source.id} source={source} choice={choice} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Windows and Screens, with their counts; the arrows, Home and End move between them. */
function KindTabs({ sources, choice, panelId }: TabsProps) {
  const { t } = useI18n();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (event: KeyboardEvent, index: number) => {
    const next = KINDS[tabTarget(event.key, index)];
    if (next && next !== KINDS[index]) {
      event.preventDefault();
      choice.showKind(next);
      tabs.current[KINDS.indexOf(next)]?.focus();
    }
  };
  return (
    <div className="picker__tabs" role="tablist" aria-label={t('voice.picker.kinds')}>
      {KINDS.map((kind, index) => (
        <KindTab
          key={kind}
          tab={{ kind, count: sources.filter((s) => s.kind === kind).length, panelId }}
          selected={choice.kind === kind}
          on={{
            ref: (element) => {
              tabs.current[index] = element;
            },
            show: () => choice.showKind(kind),
            key: (event) => move(event, index),
          }}
        />
      ))}
    </div>
  );
}

/** The tab a key moves to from tab `index`: the next or previous one around, or an end. */
function tabTarget(key: string, index: number): number {
  const last = KINDS.length - 1;
  const moves: Readonly<Record<string, number>> = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  };
  return moves[key] ?? index;
}

interface TabEvents {
  ref(element: HTMLButtonElement | null): void;
  show(): void;
  key(event: KeyboardEvent): void;
}

function KindTab(props: {
  tab: { kind: CaptureKind; count: number; panelId: string };
  selected: boolean;
  on: TabEvents;
}) {
  const { t } = useI18n();
  const { tab, selected, on } = props;
  return (
    <button
      ref={on.ref}
      type="button"
      role="tab"
      className="picker__tab"
      aria-selected={selected}
      aria-controls={tab.panelId}
      tabIndex={selected ? 0 : -1}
      onClick={on.show}
      onKeyDown={on.key}
    >
      {tab.kind === 'window' ? <WindowIcon /> : <MonitorIcon />}
      {t(TAB_LABEL[tab.kind])}
      <span className="picker__count">{tab.count}</span>
    </button>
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
